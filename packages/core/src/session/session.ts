export * as Session from "./session.js"

import { Cause, DateTime, Effect, Fiber, Option, Scope } from "effect"
import { SessionCommunication } from "@omnixa/schema/session-communication"
import type { Agent } from "@omnixa/schema/agent"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { Model } from "@omnixa/schema/model"
import type { ModelSource } from "@omnixa/schema/model-source"
import type { Provider } from "@omnixa/schema/provider"
import type { ModelGroup } from "@omnixa/schema/model-group"
import type { Permission } from "@omnixa/schema/permission"
import { Event } from "@omnixa/schema/event"
import { FSUtil } from "@omnixa/util/fs-util"
import { eq } from "drizzle-orm"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { Instance } from "../instance/service.js"
import { ProductModePolicy } from "../product-mode-policy.js"
import { KeyedMutex } from "../effect/keyed-mutex.js"
import { ShellResult } from "../shell/result.js"
import type { Skill } from "../skill.js"
import {
  BusyError,
  ControllerConflictError,
  bindingMatches,
  sameModel,
  CompactionConflictError,
  InboxConflictError,
  NotFoundError,
  PromptConflictError,
  SyntheticConflictError,
} from "./error.js"
import { SessionEvent } from "./event.js"
import { SessionExecution } from "./execution.js"
import { SessionInbox } from "./inbox.js"
import { SessionMessage } from "./message.js"
import { SessionPrompt } from "./prompt.js"
import { SessionModelSelection } from "./model-selection.js"
import { SessionInputResult } from "./input-result.js"
import { SessionRevert } from "./revert.js"
import { SessionShell } from "./shell.js"
import { SessionSkill } from "./skill.js"
import { SessionSchema } from "./schema.js"
import { SessionStore } from "./store.js"
import { SessionTable } from "./sql.js"
import { SessionComposition } from "./composition.js"
import { SessionWorkSnapshot } from "./work-snapshot.js"
import { WorkflowRun } from "../workflow/workflow-run.js"

type PromptRequest = SessionPrompt.Input & {
  id?: SessionMessage.ID
  resume?: boolean
}

// Agent selection and new cross-Session admission share this source boundary.
// It is separate from target Inbox locks so simultaneous A → B and B → A do not nest them.
const selectionLocks = KeyedMutex.makeUnsafe<SessionSchema.ID>()
export const serializedSelection = <A, E, R>(sessionID: SessionSchema.ID, effect: Effect.Effect<A, E, R>) =>
  selectionLocks.withLock(sessionID)(effect)

/**
 * Build once in the host Scope: `const sessions = yield* Session.make()`.
 * Use `sessions.forSession(id)` for handles that share host services and reload current state.
 */
export const make = Effect.fn("Session.make")(function* () {
  const bus = yield* Bus.Service
  const database = yield* Database.Service
  const store = yield* SessionStore.Service
  const instances = yield* Instance.Service
  const execution = yield* SessionExecution.Service
  const admission = yield* SessionInbox.Service
  const compositions = yield* SessionComposition.Service
  const runsOpt = yield* Effect.serviceOption(WorkflowRun.Service)
  const fs = yield* FSUtil.Service
  const scope = yield* Scope.Scope

  const get = Effect.fn("Session.get")(function* (sessionID: SessionSchema.ID) {
    const session = yield* store.get(sessionID)
    if (!session) return yield* new NotFoundError({ sessionID })
    return session
  })
  const message = Effect.fn("Session.message")(function* (sessionID: SessionSchema.ID, messageID: SessionMessage.ID) {
    const stored = yield* store.message(messageID)
    return stored?.sessionID === sessionID ? stored.message : undefined
  })
  const view = Effect.fn("Session.view")(function* (sessionID: SessionSchema.ID, input: { idle: number }) {
    const session = yield* get(sessionID)
    if (
      session.time.idle === undefined ||
      input.idle > DateTime.toEpochMillis(session.time.idle) ||
      (session.time.viewed !== undefined && DateTime.toEpochMillis(session.time.viewed) >= input.idle)
    )
      return
    yield* bus.publish(SessionEvent.Viewed, { sessionID, idle: input.idle })
  })
  const rename = Effect.fn("Session.rename")(function* (sessionID: SessionSchema.ID, input: { title: string }) {
    yield* get(sessionID)
    yield* bus.publish(SessionEvent.Renamed, { sessionID, title: input.title })
  })
  const setMetadata = Effect.fn("Session.setMetadata")(function* (
    sessionID: SessionSchema.ID,
    input: { metadata: SessionSchema.Metadata },
  ) {
    yield* get(sessionID)
    yield* bus.publish(SessionEvent.MetadataUpdated, { sessionID, metadata: input.metadata })
  })
  const setPermissions = Effect.fn("Session.setPermissions")(function* (
    sessionID: SessionSchema.ID,
    input: { permissions: Permission.Ruleset },
  ) {
    yield* get(sessionID)
    yield* bus.publish(SessionEvent.Permissions, { sessionID, permissions: input.permissions })
  })
  const switchAgent = Effect.fn("Session.switchAgent")(
    (
      sessionID: SessionSchema.ID,
      input: { agent: Agent.ID; model?: Model.Selection; controller?: SessionSchema.RootController },
    ) =>
      serializedSelection(
        sessionID,
        Effect.gen(function* () {
          const session = yield* get(sessionID)
          yield* ProductModePolicy.assertRuntimeSupported(session.mode)
          if (
            session.mode === "work" &&
            SessionWorkSnapshot.isWorkflowBound(session.workContract) &&
            input.agent !== SessionWorkSnapshot.coordinator(session.workContract)
          ) {
            return yield* new ControllerConflictError({
              sessionID,
              field: "agent",
              kind: "work_workflow_agent_locked",
              message: `Work sessions bound to a formal workflow must use agent '${SessionWorkSnapshot.coordinator(session.workContract)}'`,
            })
          }
          if (session.controller?.kind === "child") {
            if (
              !bindingMatches(session) ||
              input.agent !== session.controller.executor.agent ||
              (input.model !== undefined && !sameModel(input.model, session.controller.executor.model))
            )
              return yield* new ControllerConflictError({
                sessionID,
                field: "agent",
                kind: "meta_binding_conflict",
                message: "Delegated child binding is immutable",
              })
            return
          }
          const frozen = yield* SessionComposition.hasFrozenSelection(compositions, session)
          const agent = frozen
            ? (yield* SessionComposition.selectSessionAgent(compositions, session, input.agent)).info.id
            : input.agent
          if (
            session.agent === agent &&
            !input.controller &&
            ((frozen && input.model === undefined) ||
              (session.controller?.kind === "root" && sameModel(input.model ?? session.model, session.model)))
          )
            return
          yield* bus
            .publish(SessionEvent.AgentSelected, {
              sessionID,
              agent,
              previous: session.agent,
              model: input.model,
              controller: input.controller,
            })
            .pipe(
              Effect.catchDefect((defect) =>
                defect instanceof ControllerConflictError ? Effect.fail(defect) : Effect.die(defect),
              ),
            )
        }),
      ),
  )
  const switchModel = Effect.fn("Session.switchModel")(function* (
    sessionID: SessionSchema.ID,
    input: {
      model: Model.Selection
      groupBehavior?: ModelGroup.BehaviorSnapshot
      apply?: "future" | "current"
      selectionRevision?: number
      anchorInputID?: SessionMessage.ID
      sourceRevision?: string
    },
  ) {
    const session = yield* get(sessionID)
    yield* ProductModePolicy.assertRuntimeSupported(session.mode)
    if (yield* SessionComposition.hasFrozenSelection(compositions, session))
      yield* SessionComposition.selectSessionAgent(compositions, session)
    if (session.controller?.kind === "child") {
      if (!bindingMatches(session) || !sameModel(input.model, session.controller.executor.model))
        yield* new ControllerConflictError({
          sessionID,
          field: "model",
          kind: "meta_binding_conflict",
          message: "Delegated child binding is immutable",
        })
      return
    }
    if (input.selectionRevision !== undefined && input.selectionRevision !== (session.selectionRevision ?? 0))
      yield* new ControllerConflictError({
        sessionID,
        field: "model",
        kind: "selection_changed",
        message: "The Session model selection changed. Review the current selection before applying",
      })
    const current = input.apply === "current" ? yield* SessionInputResult.current(database.db, sessionID) : undefined
    if (
      input.apply === "current" &&
      (!current || (input.anchorInputID !== undefined && input.anchorInputID !== current.anchorInputID))
    )
      yield* new ControllerConflictError({
        sessionID,
        field: "model",
        kind: "current_input_changed",
        message: "The selected input is no longer being processed. Review the current work before applying",
      })
    if (sameModel(session.model, input.model) && input.apply !== "current") return
    const messageID = current?.anchorInputID ?? SessionMessage.ID.create()
    yield* Effect.gen(function* () {
      const selection = yield* SessionModelSelection.capture(
        session,
        {
          model: input.model,
          sourceRevision: input.sourceRevision,
        },
        messageID,
      ).pipe(instances.provide(session))
      const beforeCommit = yield* SessionModelSelection.prepareCommit(session, selection, messageID).pipe(
        Effect.provideService(Database.Service, database),
        instances.provide(session),
      )
      yield* bus.publish(
        SessionEvent.ModelSelected,
        {
          sessionID,
          model: selection?.model ?? input.model,
          previous: session.model,
          groupBehavior: input.groupBehavior,
          apply: input.apply,
          anchorInputID: current?.anchorInputID,
          sourceRevision: selection?.sourceRevision,
        },
        { commit: commitSelection(session, beforeCommit) },
      )
    }).pipe(
      Effect.catchTag(
        "Session.PromptConflictError",
        () =>
          new ControllerConflictError({
            sessionID,
            field: "model",
            kind: "source_changed",
            message: "The confirmed model source changed",
          }),
      ),
      Effect.catchDefect((defect) => selectionConflict(sessionID, defect)),
    )
  })
  const bindConnection = Effect.fn("Session.bindConnection")(function* (
    sessionID: SessionSchema.ID,
    input: { providerID: Provider.ID; connection: ModelSource.ConnectionRef; selectionRevision?: number },
  ) {
    const session = yield* get(sessionID)
    yield* ProductModePolicy.assertRuntimeSupported(session.mode)
    if (
      session.controller?.kind === "child" ||
      (session.model && Model.Selection.isGroup(session.model)) ||
      (session.executionSource && session.executionSource.source !== ExecutionSource.BuiltinID)
    )
      yield* new ControllerConflictError({
        sessionID,
        field: "model",
        kind: "model_binding_unavailable",
        message: "This Session uses a fixed executor, model group, or external execution source",
      })
    if (yield* SessionComposition.hasFrozenSelection(compositions, session))
      yield* SessionComposition.selectSessionAgent(compositions, session)
    if (input.selectionRevision !== undefined && input.selectionRevision !== (session.selectionRevision ?? 0))
      yield* new ControllerConflictError({
        sessionID,
        field: "model",
        kind: "selection_changed",
        message: "The Session model selection changed. Review its connection before applying",
      })
    const messageID = SessionMessage.ID.create()
    yield* Effect.gen(function* () {
      const beforeCommit = yield* SessionModelSelection.prepareCommit(session, undefined, messageID, input).pipe(
        Effect.provideService(Database.Service, database),
        instances.provide(session),
      )
      yield* bus.publish(
        SessionEvent.ModelBindingSelected,
        {
          sessionID,
          providerID: input.providerID,
          connection: input.connection,
        },
        { commit: commitSelection(session, beforeCommit) },
      )
    }).pipe(
      Effect.catchTag(
        "Session.PromptConflictError",
        () =>
          new ControllerConflictError({
            sessionID,
            field: "model",
            kind: "source_changed",
            message: "The confirmed model source changed",
          }),
      ),
      Effect.catchDefect((defect) => selectionConflict(sessionID, defect)),
    )
  })
  const commitSelection = (session: SessionSchema.Info, beforeCommit: Effect.Effect<void>) => () =>
    Effect.gen(function* () {
      const row = yield* database.db
        .select({ revision: SessionTable.selection_revision })
        .from(SessionTable)
        .where(eq(SessionTable.id, session.id))
        .get()
        .pipe(Effect.orDie)
      if (row?.revision !== (session.selectionRevision ?? 0) + 1)
        yield* Effect.die(
          new ControllerConflictError({
            sessionID: session.id,
            field: "model",
            kind: "selection_changed",
            message: "The Session model selection changed before this choice was applied",
          }),
        )
      yield* beforeCommit
    })
  const selectionConflict = (sessionID: SessionSchema.ID, defect: unknown) =>
    defect instanceof ControllerConflictError
      ? Effect.fail(defect)
      : defect instanceof SessionInbox.LifecycleConflict
        ? Effect.fail(
            new ControllerConflictError({
              sessionID,
              field: "model",
              kind: defect.reason ?? "source_changed",
              message: "The confirmed model source changed before it was applied",
            }),
          )
        : Effect.die(defect)
  const switchExecutionSource = Effect.fn("Session.switchExecutionSource")(function* (
    sessionID: SessionSchema.ID,
    input: { executionSource: ExecutionSource.Selection },
  ) {
    const session = yield* get(sessionID)
    yield* ProductModePolicy.assertRuntimeSupported(session.mode)
    if (session.controller?.kind === "child") {
      return yield* new ControllerConflictError({
        sessionID,
        field: "executionSource",
        kind: "meta_binding_conflict",
        message: "Delegated child binding is immutable",
      })
    }
    return yield* bus.publish(SessionEvent.ExecutionSourceSelected, {
      sessionID,
      executionSource: input.executionSource,
      previous: session.executionSource,
    })
  })
  const mutatePending = (
    sessionID: SessionSchema.ID,
    inboxID: SessionMessage.ID,
    mutation: (input: {
      readonly id: SessionMessage.ID
      readonly sessionID: SessionSchema.ID
    }) => Effect.Effect<void, SessionInbox.LifecycleConflict>,
  ) =>
    mutation({ sessionID, id: inboxID }).pipe(
      Effect.catchTag("SessionInbox.LifecycleConflict", (error) =>
        Effect.gen(function* () {
          yield* get(sessionID)
          return yield* new InboxConflictError({ sessionID, inboxID, reason: error.reason })
        }),
      ),
    )

  const inbox = Effect.fn("Session.inbox")(function* (sessionID: SessionSchema.ID) {
    yield* get(sessionID)
    return yield* admission.list(sessionID)
  })
  const cancelInbox = Effect.fn("Session.cancelInbox")(
    (sessionID: SessionSchema.ID, inboxID: SessionMessage.ID) => mutatePending(sessionID, inboxID, admission.cancel),
    Effect.uninterruptible,
  )
  const steerInbox = Effect.fn("Session.steerInbox")(function* (
    sessionID: SessionSchema.ID,
    inboxID: SessionMessage.ID,
  ) {
    yield* mutatePending(sessionID, inboxID, admission.steer)
    yield* execution.wake(sessionID)
  }, Effect.uninterruptible)
  const queueInbox = Effect.fn("Session.queueInbox")(
    (sessionID: SessionSchema.ID, inboxID: SessionMessage.ID) => mutatePending(sessionID, inboxID, admission.queue),
    Effect.uninterruptible,
  )
  const prompt = Effect.fn("Session.prompt")((sessionID: SessionSchema.ID, input: PromptRequest) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const session = yield* get(sessionID)
        yield* ProductModePolicy.assertRuntimeSupported(session.mode)
        const messageID = input.id ?? SessionMessage.ID.create()
        const admitted = yield* Effect.gen(function* () {
          const existing = yield* admission.reconcile({
            id: messageID,
            sessionID: session.id,
            type: "user",
            delivery: input.delivery ?? "steer",
          })
          if (existing) return existing
          if (
            input.selection?.selectionRevision !== undefined &&
            input.selection.selectionRevision !== (session.selectionRevision ?? 0)
          )
            return yield* new PromptConflictError({ sessionID, messageID, reason: "selection_changed" })
          const selection = yield* SessionModelSelection.capture(session, input.selection, messageID).pipe(
            instances.provide(session),
          )
          if (
            selection &&
            session.controller?.kind === "child" &&
            !sameModel(selection.model, session.controller.executor.model)
          )
            return yield* new ControllerConflictError({
              sessionID,
              field: "model",
              kind: "meta_binding_conflict",
              message: "Delegated child binding is immutable",
            })
          const preparedPrompt = SessionPrompt.prepare({ session, messageID, input: { ...input, selection } }).pipe(
            Effect.provideService(Instance.Service, instances),
            Effect.provideService(FSUtil.Service, fs),
            Effect.provideService(SessionComposition.Service, compositions),
          )
          const item = yield* restore(
            Option.isSome(runsOpt)
              ? preparedPrompt.pipe(Effect.provideService(WorkflowRun.Service, runsOpt.value))
              : preparedPrompt,
          )
          // Commit a staged revert only after preparation succeeds, before admitting new work.
          const latest = yield* get(sessionID)
          if ((session.selectionRevision ?? 0) !== (latest.selectionRevision ?? 0))
            return yield* new PromptConflictError({ sessionID, messageID, reason: "selection_changed" })
          const beforeCommit = yield* SessionModelSelection.prepareCommit(session, selection, messageID).pipe(
            Effect.provideService(Database.Service, database),
            instances.provide(session),
          )
          if (latest.revert) yield* SessionRevert.commit(bus, latest, database.db)
          return yield* admission.admit({
            id: messageID,
            sessionID: session.id,
            item,
            beforeCommit,
          })
        }).pipe(
          Effect.catchCause((cause) => {
            if (Cause.hasInterrupts(cause)) return Effect.failCause(cause)
            return admission
              .reconcile({
                id: messageID,
                sessionID,
                type: "user",
                delivery: input.delivery ?? "steer",
              })
              .pipe(
                Effect.flatMap((stored) => (stored === undefined ? Effect.failCause(cause) : Effect.succeed(stored))),
              )
          }),
          Effect.catchTag(
            "SessionInbox.LifecycleConflict",
            (error) =>
              new PromptConflictError({
                sessionID,
                messageID,
                reason: error.reason === "delivered" ? undefined : error.reason,
              }),
          ),
        )
        if (input.resume !== false) yield* execution.wake(sessionID)
        return admitted
      }),
    ),
  )
  const shell = Effect.fn("Session.shell")(function* (
    sessionID: SessionSchema.ID,
    input: { id?: SessionMessage.ID; command: string },
  ) {
    const session = yield* get(sessionID)
    // The server owns completion recording even if the submitting client disconnects.
    yield* ProductModePolicy.assertRuntimeSupported(session.mode)
    const running = yield* Effect.gen(function* () {
      const started = yield* SessionShell.start({ session, command: input.command }).pipe(
        Effect.provideService(Instance.Service, instances),
        Effect.tapError((error) =>
          synthetic(sessionID, {
            text: `User shell command failed to start:\n${input.command}\n\n${error.message}`,
            description: input.command,
            metadata: { source: "shell", state: "error" },
            resume: false,
          }),
        ),
        Effect.orDie,
      )
      yield* bus.publish(
        SessionEvent.Shell.Started,
        {
          sessionID,
          shell: started.info,
        },
        { id: input.id ? Event.ID.make(input.id.replace(/^msg_/, "evt_")) : undefined },
      )
      const terminal = yield* started.result
      const preview = yield* started.output
      yield* bus.publish(SessionEvent.Shell.Ended, {
        sessionID,
        shell: terminal.info,
        output: preview,
      })
      yield* synthetic(sessionID, {
        ...ShellResult.userNotification(terminal),
        resume: false,
      }).pipe(
        Effect.catchTag("Session.NotFoundError", () => Effect.void),
        Effect.orDie,
      )
    }).pipe(Effect.forkIn(scope, { startImmediately: true }))
    yield* Fiber.join(running)
  })
  const skill = Effect.fn("Session.skill")(function* (
    sessionID: SessionSchema.ID,
    input: { messageID?: SessionMessage.ID; skill: Skill.ID; resume?: boolean },
  ) {
    const session = yield* get(sessionID)
    yield* ProductModePolicy.assertRuntimeSupported(session.mode)
    const skill = yield* SessionSkill.get({ session, skill: input.skill }).pipe(
      Effect.provideService(Instance.Service, instances),
      Effect.provideService(SessionComposition.Service, compositions),
    )
    yield* bus.publish(
      SessionEvent.Skill.Activated,
      {
        sessionID,
        id: skill.id,
        name: skill.name,
        text: skill.content,
      },
      { id: input.messageID ? Event.ID.make(input.messageID.replace(/^msg_/, "evt_")) : undefined },
    )
    if (input.resume !== false)
      yield* execution
        .resume(sessionID)
        .pipe(Effect.ignore, Effect.forkIn(scope, { startImmediately: true }), Effect.asVoid)
  })
  const compact = Effect.fn("Session.compact")(function* (
    sessionID: SessionSchema.ID,
    input: { id?: SessionMessage.ID; delivery?: SessionInbox.Delivery },
  ) {
    const session = yield* get(sessionID)
    yield* ProductModePolicy.assertRuntimeSupported(session.mode)
    if (session.revert) yield* SessionRevert.commit(bus, session, database.db)
    const inputID = input.id ?? SessionMessage.ID.create()
    const admitted = yield* admission
      .admitCompaction({
        id: inputID,
        sessionID,
        delivery: input.delivery ?? "steer",
        // Existing controls reconcile before reading a source that may since have changed.
        prepare: Effect.gen(function* () {
          const current = yield* get(sessionID)
          const active = yield* SessionInputResult.current(database.db, sessionID)
          const previous = active
            ? (yield* store.messages({ sessionID, type: "assistant", order: "desc", limit: 1 }))[0]
            : undefined
          const attempt = previous?.type === "assistant" ? previous.attempts?.at(-1) : undefined
          const original = active ? (yield* store.message(active.anchorInputID))?.message : undefined
          const intent =
            attempt?.resultAnchorInputID === active?.anchorInputID && attempt !== undefined
              ? { model: { ...attempt.model, connection: attempt.connection }, sourceRevision: attempt.sourceRevision }
              : original?.type === "user"
                ? original.selection
                : undefined
          const selection = yield* SessionModelSelection.capture(current, intent, inputID).pipe(
            instances.provide(current),
          )
          const beforeCommit = yield* SessionModelSelection.prepareCommit(current, selection, inputID).pipe(
            Effect.provideService(Database.Service, database),
            instances.provide(current),
          )
          return { selection, beforeCommit }
        }),
      })
      .pipe(
        Effect.catchTag("SessionInbox.LifecycleConflict", () => new CompactionConflictError({ sessionID, inputID })),
        Effect.catchTag("Session.ControllerConflictError", () => new CompactionConflictError({ sessionID, inputID })),
        Effect.catchTag("Session.PromptConflictError", () => new CompactionConflictError({ sessionID, inputID })),
        Effect.catchTag("Session.MessageDecodeError", () => new CompactionConflictError({ sessionID, inputID })),
      )
    yield* execution.wake(sessionID)
    return admitted
  })
  const wait = Effect.fn("Session.wait")(function* (sessionID: SessionSchema.ID) {
    yield* get(sessionID)
    yield* execution.awaitIdle(sessionID)
  })
  const resume = Effect.fn("Session.resume")(function* (sessionID: SessionSchema.ID) {
    const session = yield* get(sessionID)
    yield* ProductModePolicy.assertRuntimeSupported(session.mode)
    yield* execution.resume(sessionID)
  })
  const synthetic = Effect.fn("Session.synthetic")(
    (
      sessionID: SessionSchema.ID,
      input: {
        id?: SessionMessage.ID
        text: string
        description?: string
        metadata?: Record<string, unknown>
        delivery?: SessionInbox.Delivery
        resume?: boolean
      },
      options?: { readonly communication?: SessionCommunication.Record },
    ) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          yield* get(sessionID)
          const inputID = input.id ?? SessionMessage.ID.create()
          const admittedInput = {
            type: "synthetic",
            payload: SessionInbox.SyntheticPayload.make({
              text: input.text,
              description: input.description,
              metadata: input.metadata,
            }),
            delivery: SessionInbox.Delivery.make(input.delivery ?? "steer"),
          } satisfies SessionInbox.Item
          const admitted = yield* admission
            .admit({
              id: inputID,
              sessionID,
              item: admittedInput,
              communication: options?.communication,
            })
            .pipe(
              Effect.catchTag(
                "SessionInbox.LifecycleConflict",
                () => new SyntheticConflictError({ sessionID, inputID }),
              ),
            )
          if (input.resume !== false && !(yield* get(sessionID)).revert) yield* execution.wake(sessionID)
          return admitted
        }),
      ),
  )
  const interrupt = Effect.fn("Session.interrupt")(
    (sessionID: SessionSchema.ID, options?: { readonly resume?: boolean }) =>
      Effect.uninterruptible(execution.interrupt(sessionID, options)),
  )
  const stage = Effect.fn("Session.revert.stage")(function* (
    sessionID: SessionSchema.ID,
    input: { messageID: SessionMessage.ID; files?: boolean },
  ) {
    const session = yield* get(sessionID)
    if (yield* execution.isActive(sessionID)) return yield* new BusyError({ sessionID })
    return yield* SessionRevert.stage({ session, messageID: input.messageID, files: input.files }).pipe(
      Effect.provideService(Instance.Service, instances),
      Effect.provideService(Database.Service, database),
      Effect.provideService(Bus.Service, bus),
    )
  })
  const clear = Effect.fn("Session.revert.clear")(function* (sessionID: SessionSchema.ID) {
    const session = yield* get(sessionID)
    if (yield* execution.isActive(sessionID)) return yield* new BusyError({ sessionID })
    yield* SessionRevert.clear(session).pipe(
      Effect.provideService(Instance.Service, instances),
      Effect.provideService(Bus.Service, bus),
    )
    return yield* execution.wake(sessionID)
  })
  const commit = Effect.fn("Session.revert.commit")(function* (sessionID: SessionSchema.ID) {
    const session = yield* get(sessionID)
    if (yield* execution.isActive(sessionID)) return yield* new BusyError({ sessionID })
    return yield* SessionRevert.commit(bus, session, database.db)
  })
  const revert = { stage, clear, commit }
  const operations = {
    get,
    message,
    view,
    rename,
    setMetadata,
    setPermissions,
    switchAgent,
    switchModel,
    bindConnection,
    switchExecutionSource,
    inbox,
    prompt,
    synthetic,
    shell,
    skill,
    compact,
    wait,
    resume,
    interrupt,
    cancelInbox,
    steerInbox,
    queueInbox,
    revert,
  }

  const forSession = (sessionID: SessionSchema.ID) => {
    const get = operations.get.bind(undefined, sessionID)
    const message = operations.message.bind(undefined, sessionID)
    const view = operations.view.bind(undefined, sessionID)
    const rename = operations.rename.bind(undefined, sessionID)
    const setMetadata = operations.setMetadata.bind(undefined, sessionID)
    const setPermissions = operations.setPermissions.bind(undefined, sessionID)
    const switchAgent = operations.switchAgent.bind(undefined, sessionID)
    const switchModel = operations.switchModel.bind(undefined, sessionID)
    const bindConnection = operations.bindConnection.bind(undefined, sessionID)
    const switchExecutionSource = operations.switchExecutionSource.bind(undefined, sessionID)
    const inbox = operations.inbox.bind(undefined, sessionID)
    const prompt = operations.prompt.bind(undefined, sessionID)
    const synthetic = operations.synthetic.bind(undefined, sessionID)
    const shell = operations.shell.bind(undefined, sessionID)
    const skill = operations.skill.bind(undefined, sessionID)
    const compact = operations.compact.bind(undefined, sessionID)
    const wait = operations.wait.bind(undefined, sessionID)
    const resume = operations.resume.bind(undefined, sessionID)
    const interrupt = operations.interrupt.bind(undefined, sessionID)
    const cancelInbox = operations.cancelInbox.bind(undefined, sessionID)
    const steerInbox = operations.steerInbox.bind(undefined, sessionID)
    const queueInbox = operations.queueInbox.bind(undefined, sessionID)
    const stage = operations.revert.stage.bind(undefined, sessionID)
    const clear = operations.revert.clear.bind(undefined, sessionID)
    const commit = operations.revert.commit.bind(undefined, sessionID)
    const revert = { stage, clear, commit }

    return {
      id: sessionID,
      get,
      message,
      view,
      rename,
      setMetadata,
      setPermissions,
      switchAgent,
      switchModel,
      bindConnection,
      switchExecutionSource,
      inbox,
      prompt,
      synthetic,
      shell,
      skill,
      compact,
      wait,
      resume,
      interrupt,
      cancelInbox,
      steerInbox,
      queueInbox,
      revert,
    }
  }
  return { forSession }
})

export type Handle = ReturnType<Effect.Success<ReturnType<typeof make>>["forSession"]>

// Mirrors the shell tool's in-memory preview safety limit.
