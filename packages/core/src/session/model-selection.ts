export * as SessionModelSelection from "./model-selection.js"

import { and, asc, eq, gte, inArray, lt } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { Model } from "../model.js"
import { ModelResolver } from "../model-resolver.js"
import { Provider } from "../provider.js"
import { Integration } from "../integration.js"
import { Plugin } from "../plugin/service.js"
import { CredentialTable } from "../credential/sql.js"
import { Database } from "../database/database.js"
import { ControllerConflictError, PromptConflictError, sameModel } from "./error.js"
import { SessionInbox } from "./inbox.js"
import { SessionInboxTable, SessionMessageTable } from "./sql.js"
import type { ModelSource } from "@omnixa/schema/model-source"
import type { Session } from "@omnixa/schema/session"
import { SessionMessage } from "@omnixa/schema/session-message"

/** An old input may inherit evidence preceding admission, never a later account's activity. */
export const recoverLegacy = Effect.fn("SessionModelSelection.recoverLegacy")(function* (
  db: Database.Interface["db"],
  session: Session.Info,
  inputID: SessionMessage.ID,
) {
  const pending = yield* db
    .select({ seq: SessionInboxTable.enqueued_seq })
    .from(SessionInboxTable)
    .where(and(eq(SessionInboxTable.session_id, session.id), eq(SessionInboxTable.id, inputID)))
    .get()
    .pipe(Effect.orDie)
  const boundary = pending?.seq
  const rows =
    boundary === undefined
      ? []
      : yield* db
          .select()
          .from(SessionMessageTable)
          .where(and(eq(SessionMessageTable.session_id, session.id), lt(SessionMessageTable.seq, boundary)))
          .orderBy(asc(SessionMessageTable.seq))
          .all()
          .pipe(Effect.orDie)
  const messages = rows.map((row) => ({
    seq: row.seq,
    message: Schema.decodeUnknownSync(SessionMessage.Info)({ ...row.data, id: row.id, type: row.type }),
  }))
  const selected = messages.findLast((row) => row.message.type === "model-switched")?.message
  const model = selected?.type === "model-switched" ? selected.model : session.model
  const changed = messages.findLast((row) =>
    ["model-switched", "agent-switched", "location-switched"].includes(row.message.type),
  )
  if (changed?.message.type === "model-switched" && Model.Selection.isGroup(changed.message.model))
    return { model: changed.message.model }
  if (boundary !== undefined && session.model && Model.Selection.isGroup(session.model)) {
    const later = yield* db
      .select({ id: SessionMessageTable.id })
      .from(SessionMessageTable)
      .where(
        and(
          eq(SessionMessageTable.session_id, session.id),
          gte(SessionMessageTable.seq, boundary),
          inArray(SessionMessageTable.type, ["model-switched", "agent-switched", "location-switched"]),
        ),
      )
      .limit(1)
      .get()
      .pipe(Effect.orDie)
    if (!later) return { model: session.model }
  }
  const attempts = messages.flatMap((row) =>
    row.seq > (changed?.seq ?? -1) &&
    row.message.type === "assistant" &&
    row.message.completion !== undefined &&
    boundary !== undefined &&
    row.message.completion.seq < boundary
      ? (row.message.attempts ?? [])
      : [],
  )
  const proof = attempts[0]
  if (
    proof?.sourceRevision !== undefined &&
    !Model.Selection.isGroup(proof.selection) &&
    attempts.every(
      (attempt) =>
        !Model.Selection.isGroup(attempt.selection) &&
        attempt.sourceRevision === proof.sourceRevision &&
        sameModel(
          { ...attempt.model, connection: attempt.connection },
          { ...proof.model, connection: proof.connection },
        ),
    ) &&
    (selected?.type !== "model-switched" ||
      (!Model.Selection.isGroup(selected.model) &&
        sameModel(selected.model, {
          ...proof.model,
          ...(selected.model.connection === undefined ? {} : { connection: proof.connection }),
        })))
  ) {
    const intent = { model: { ...proof.model, connection: proof.connection }, sourceRevision: proof.sourceRevision }
    yield* ModelResolver.validateSource(intent)
    return intent
  }
  return yield* new ModelResolver.ModelConfigurationError({
    providerID: model && !Model.Selection.isGroup(model) ? model.providerID : Provider.ID.make("unknown"),
    modelID: model && !Model.Selection.isGroup(model) ? model.id : Model.ID.make("unknown"),
    package: "unknown",
    detail:
      "This older input has no confirmed model connection. Withdraw it to the draft, review its connection in Settings, then send it again",
  })
})

/** Freeze the effective account before an input can wait in the durable inbox. */
export const capture = Effect.fn("SessionModelSelection.capture")(function* (
  session: Session.Info,
  intent: Model.Intent | undefined,
  messageID: SessionMessage.ID,
) {
  yield* Plugin.awaitActivation
  const models = yield* Model.Service
  const selected = intent?.model ?? session.model ?? (yield* models.selection())
  if (selected === undefined) return undefined
  if (Model.Selection.isGroup(selected))
    return { ...intent, model: selected, selectionRevision: session.selectionRevision ?? 0 }
  const providers = yield* Provider.Service
  const integrations = yield* Integration.Service
  const bound =
    selected.connection ??
    session.modelBindings?.[selected.providerID] ??
    (session.model && !Model.Selection.isGroup(session.model) && session.model.providerID === selected.providerID
      ? session.model.connection
      : undefined)
  const provider = yield* providers.get(selected.providerID, bound)
  const integrationID = provider?.integrationID ?? Integration.ID.make(selected.providerID)
  const access = bound
    ? yield* integrations.connection.get(integrationID, bound)
    : yield* integrations.connection.active(integrationID)
  const connection: ModelSource.ConnectionRef | undefined =
    bound ??
    (access?.type === "credential"
      ? { type: "credential", id: access.id }
      : access?.type === "env"
        ? { type: "env", name: access.name }
        : undefined)
  const model = yield* models.get(selected.providerID, selected.id, connection)
  if (
    !provider ||
    (bound !== undefined && access === undefined) ||
    access?.status?.status === "needs_auth" ||
    !model?.enabled ||
    (selected.variant !== undefined &&
      selected.variant !== "default" &&
      !model.variants.some((variant) => variant.id === selected.variant))
  )
    return yield* new ControllerConflictError({
      sessionID: session.id,
      field: "model",
      kind: "model_source_unavailable",
      message: "The selected model, variant, or connection is unavailable",
    })
  if (intent?.sourceRevision !== undefined && intent.sourceRevision !== model.sourceRevision)
    return yield* new PromptConflictError({ sessionID: session.id, messageID, reason: "source_changed" })
  return {
    model: { ...selected, ...(connection === undefined ? {} : { connection }) },
    selectionRevision: session.selectionRevision ?? 0,
    ...(model.sourceRevision === undefined ? {} : { sourceRevision: model.sourceRevision }),
  }
})

/** Prepare catalogs outside the Bus transaction, then use owner revisions and stored identity at commit. */
export const prepareCommit = Effect.fn("SessionModelSelection.prepareCommit")(function* (
  session: Session.Info,
  selection: Model.Intent | undefined,
  messageID: SessionMessage.ID,
  binding?: { readonly providerID: Provider.ID; readonly connection: ModelSource.ConnectionRef },
) {
  if (selection === undefined && binding === undefined) return Effect.void
  const models = yield* Model.Service
  const providers = yield* Provider.Service
  const integrations = yield* Integration.Service
  const database = yield* Database.Service
  if (selection === undefined) yield* Plugin.awaitActivation
  while (true) {
    const modelRevision = models.revision()
    const providerRevision = providers.revision()
    const integrationRevision = integrations.revision()
    if (selection) yield* capture(session, selection, messageID)
    const direct = binding ?? (selection && !Model.Selection.isGroup(selection.model) ? selection.model : undefined)
    const provider = direct ? yield* providers.get(direct.providerID, direct.connection) : undefined
    const integrationID = provider?.integrationID ?? (direct ? Integration.ID.make(direct.providerID) : undefined)
    const connection =
      direct?.connection && integrationID
        ? yield* integrations.connection.get(integrationID, direct.connection)
        : undefined
    if (
      direct &&
      (!provider ||
        (direct.connection !== undefined && connection === undefined) ||
        connection?.status?.status === "needs_auth")
    )
      return yield* new ControllerConflictError({
        sessionID: session.id,
        field: "model",
        kind: "model_source_unavailable",
        message: "The selected platform connection is unavailable",
      })
    // A managed account belongs to a live activation and has no row in the credential store.
    const managed =
      integrationID && connection?.type === "credential"
        ? integrations.connection.managed?.(integrationID, connection.id)
        : undefined
    // The first connection view can materialize a catalog and advance its own revision.
    if (
      models.revision() !== modelRevision ||
      providers.revision() !== providerRevision ||
      integrations.revision() !== integrationRevision
    )
      continue
    return Effect.gen(function* () {
      if (
        models.revision() !== modelRevision ||
        providers.revision() !== providerRevision ||
        integrations.revision() !== integrationRevision
      )
        yield* Effect.die(new SessionInbox.LifecycleConflict({ id: messageID, reason: "source_changed" }))
      if (connection?.type !== "credential") return
      if (managed && integrationID) {
        if (
          managed.providerID !== direct?.providerID ||
          integrations.connection.managed?.(integrationID, connection.id) !== managed
        )
          yield* Effect.die(new SessionInbox.LifecycleConflict({ id: messageID, reason: "source_changed" }))
        return
      }
      const stored = yield* database.db
        .select({
          generation: CredentialTable.generation,
          instanceID: CredentialTable.instance_id,
          integrationID: CredentialTable.integration_id,
        })
        .from(CredentialTable)
        .where(eq(CredentialTable.id, connection.id))
        .get()
        .pipe(Effect.orDie)
      if (
        !stored ||
        stored.generation !== (connection.generation ?? 0) ||
        (stored.instanceID ?? undefined) !== connection.instanceID ||
        stored.integrationID !== integrationID
      )
        yield* Effect.die(new SessionInbox.LifecycleConflict({ id: messageID, reason: "source_changed" }))
    })
  }
})
