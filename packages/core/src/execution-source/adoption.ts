export * as ExecutionSourceAdoption from "./adoption.js"

import { createHash } from "node:crypto"
import { Effect, Schema } from "effect"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import type { Session } from "@omnixa/schema/session"
import { CompositionDigest } from "../composition/digest.js"
import type { Database } from "../database/database.js"
import { SessionComposition } from "../session/composition.js"
import { SessionSourceAdoptionTable } from "../session/sql.js"
import { ExecutionSourceRegistry } from "./registry.js"
import { ExecutionSourceStore } from "./store.js"

type DB = Database.Interface["db"]

export class AdoptionError extends Schema.TaggedError<AdoptionError>()("ExecutionSource.AdoptionError", {
  code: Schema.Literals([
    "confirmation_required",
    "unverified_producer",
    "source_unavailable",
    "digest_drift",
    "location_drift",
    "selection_drift",
    "producer_drift",
    "invalid_token",
    "child_immutable",
  ]),
  message: Schema.String,
  diagnostics: Schema.optional(Schema.Array(Schema.String)),
}) {}

function computeAdoptionToken(input: {
  readonly sessionID: string
  readonly planDigest: string
  readonly executionDigest: string
  readonly locationDirectory: string
  readonly locationWorkspaceID?: string
  readonly selectionKey: string
  readonly sourceID: string
  readonly contributionID: string
  readonly producerID: string
  readonly producerRevision: string
  readonly connectionKey: string
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        v: 1,
        sessionID: input.sessionID,
        planDigest: input.planDigest,
        executionDigest: input.executionDigest,
        locationDirectory: input.locationDirectory,
        locationWorkspaceID: input.locationWorkspaceID ?? null,
        selectionKey: input.selectionKey,
        sourceID: input.sourceID,
        contributionID: input.contributionID,
        producerID: input.producerID,
        producerRevision: input.producerRevision,
        connectionKey: input.connectionKey,
      }),
    )
    .digest("hex")
}

/**
 * Computes current executionDigest for any Session that holds an adopted Composition snapshot
 * (covering both Custom mode and adopted Coding roots).
 */
export const currentSnapshotDigests = Effect.fn("ExecutionSourceAdoption.currentSnapshotDigests")(function* (
  compositions: SessionComposition.Interface,
  session: Session.Info,
) {
  const exists = yield* compositions.exists(session.id)
  if (!exists) return undefined
  const snapshot = yield* compositions.get(session.id).pipe(Effect.option)
  if (snapshot._tag === "None" || !snapshot.value) return undefined
  const snap = snapshot.value
  const executionDigest =
    snap.version === 2
      ? CompositionDigest.computeExecutionDigest(snap.data)
      : CompositionDigest.computeDigest(snap.data)
  return {
    planDigest: snap.digest,
    executionDigest,
    snapshot: snap,
  }
})

/**
 * Pure read-only preview for selecting an external execution source on a Session.
 * Never spawns a native process. Issues a verifiable adoption confirmation for managed/adopted roots.
 */
export const preview = Effect.fn("ExecutionSourceAdoption.preview")(function* (input: {
  readonly session: Session.Info
  readonly selection: ExecutionSource.Selection
  readonly compositions: SessionComposition.Interface
  readonly registry: ExecutionSourceRegistry.Interface
}) {
  const { session, selection, compositions, registry } = input
  const digests = yield* currentSnapshotDigests(compositions, session)
  const connectionKey = ExecutionSourceStore.connectionKeyOf(selection)
  const selectionKey = ExecutionSourceStore.selectionKeyOf(selection)
  const diagnostics: string[] = []

  if (session.controller?.kind === "child") {
    return {
      sessionID: session.id,
      requiresConfirmation: false,
      planDigest: digests?.planDigest,
      executionDigest: digests?.executionDigest ?? "none",
      location: session.location,
      selectionKey,
      sourceID: selection.source,
      contributionID: selection.contributionID ?? selection.source,
      connectionKey,
      requiredCapabilities: [],
      compatible: false,
      diagnostics: ["Delegated child Session execution binding is immutable"],
    } satisfies ExecutionSource.SourceAdoptionPreview
  }

  const entry = yield* registry.get(selection.contributionID ?? selection.source)
  if (!entry) {
    return {
      sessionID: session.id,
      requiresConfirmation: digests !== undefined && selection.source !== ExecutionSource.BuiltinID,
      planDigest: digests?.planDigest,
      executionDigest: digests?.executionDigest ?? "none",
      location: session.location,
      selectionKey,
      sourceID: selection.source,
      contributionID: selection.contributionID ?? selection.source,
      connectionKey,
      requiredCapabilities: [],
      compatible: false,
      diagnostics: [`Execution source "${selection.contributionID ?? selection.source}" is not registered`],
    } satisfies ExecutionSource.SourceAdoptionPreview
  }

  if (entry.availability.status !== "ready") {
    diagnostics.push(`Source unavailable (${entry.availability.status}): ${entry.availability.reason}`)
  }

  const isExternal = entry.kind === "external"
  const requiresConfirmation = isExternal && digests !== undefined

  if (requiresConfirmation && (!entry.verifiedProducer || !entry.producer)) {
    diagnostics.push("External execution source lacks a host-verified producer identity required for managed adoption")
  }

  const requiredCapabilities: string[] = []
  if (isExternal) {
    requiredCapabilities.push("persistentSession", "cancel")
    if (entry.capabilities.persistentSession === "unsupported") {
      diagnostics.push("Source does not support persistent main sessions")
    }
  }

  const compatible = diagnostics.length === 0
  const confirmation: ExecutionSource.SourceAdoptionConfirmation | undefined =
    requiresConfirmation && compatible && entry.producer && digests
      ? {
          planDigest: digests.planDigest,
          executionDigest: digests.executionDigest,
          location: session.location,
          selectionKey,
          sourceID: entry.id,
          contributionID: entry.contributionID,
          producer: entry.producer,
          connectionKey,
          token: computeAdoptionToken({
            sessionID: session.id,
            planDigest: digests.planDigest,
            executionDigest: digests.executionDigest,
            locationDirectory: session.location.directory,
            locationWorkspaceID: session.location.workspaceID,
            selectionKey,
            sourceID: entry.id,
            contributionID: entry.contributionID,
            producerID: entry.producer.id,
            producerRevision: entry.producer.revision,
            connectionKey,
          }),
        }
      : undefined

  return {
    sessionID: session.id,
    requiresConfirmation,
    planDigest: digests?.planDigest,
    executionDigest: digests?.executionDigest ?? "none",
    location: session.location,
    selectionKey,
    sourceID: entry.id,
    contributionID: entry.contributionID,
    producer: entry.producer,
    connectionKey,
    requiredCapabilities,
    compatible,
    diagnostics,
    confirmation,
  } satisfies ExecutionSource.SourceAdoptionPreview
})

/**
 * Recomputes executionDigest and verifies Location, selection, and exact producer identity inside the commit boundary.
 * Records durable adoption facts in `session_source_adoption` without mutating `composition.data` or child bindings.
 */
export const verifyAndCommit = Effect.fn("ExecutionSourceAdoption.verifyAndCommit")(function* (input: {
  readonly db: DB
  readonly session: Session.Info
  readonly selection: ExecutionSource.Selection
  readonly compositions: SessionComposition.Interface
  readonly registry: ExecutionSourceRegistry.Interface
}) {
  const { db, session, selection, compositions, registry } = input
  if (session.controller?.kind === "child") {
    return yield* new AdoptionError({
      code: "child_immutable",
      message: "Delegated child Session execution source cannot be overridden",
    })
  }
  if (selection.source === ExecutionSource.BuiltinID) return undefined

  const digests = yield* currentSnapshotDigests(compositions, session)
  if (!digests) return undefined

  const entry = yield* registry.get(selection.contributionID ?? selection.source)
  if (!entry) {
    return yield* new AdoptionError({
      code: "source_unavailable",
      message: `Execution source "${selection.source}" is not registered`,
    })
  }
  if (entry.availability.status !== "ready") {
    return yield* new AdoptionError({
      code: "source_unavailable",
      message: `Execution source "${entry.id}" is unavailable: ${entry.availability.reason}`,
    })
  }
  if (!entry.verifiedProducer || !entry.producer) {
    return yield* new AdoptionError({
      code: "unverified_producer",
      message: `Execution source "${entry.contributionID}" cannot be adopted without a verified producer`,
    })
  }

  const connectionKey = ExecutionSourceStore.connectionKeyOf(selection)
  const selectionKey = ExecutionSourceStore.selectionKeyOf(selection)

  // Already adopted for this exact Session + executionDigest + contribution + producer + connection + location?
  const existing = yield* ExecutionSourceStore.findSourceAdoption(db, {
    sessionID: session.id,
    executionDigest: digests.executionDigest,
    contributionID: entry.contributionID,
    connectionKey,
  })
  if (
    existing &&
    existing.producer.id === entry.producer.id &&
    existing.producer.revision === entry.producer.revision &&
    existing.location.directory === session.location.directory &&
    existing.location.workspaceID === session.location.workspaceID &&
    existing.selectionKey === selectionKey
  ) {
    return existing
  }

  const confirmation = selection.adoption
  if (!confirmation) {
    return yield* new AdoptionError({
      code: "confirmation_required",
      message: "Selecting a new external execution source on an adopted Session requires server preview confirmation",
    })
  }
  if (confirmation.planDigest !== digests.planDigest || confirmation.executionDigest !== digests.executionDigest) {
    return yield* new AdoptionError({
      code: "digest_drift",
      message: "Session composition executionDigest drifted after preview; re-preview and confirm",
      diagnostics: [
        `expected executionDigest=${confirmation.executionDigest}`,
        `actual executionDigest=${digests.executionDigest}`,
      ],
    })
  }
  if (
    confirmation.location.directory !== session.location.directory ||
    confirmation.location.workspaceID !== session.location.workspaceID
  ) {
    return yield* new AdoptionError({
      code: "location_drift",
      message: "Session location drifted after preview; re-preview and confirm",
    })
  }
  if (confirmation.selectionKey !== selectionKey || confirmation.connectionKey !== connectionKey) {
    return yield* new AdoptionError({
      code: "selection_drift",
      message: "Execution source selection or connection drifted after preview",
    })
  }
  if (
    confirmation.contributionID !== entry.contributionID ||
    confirmation.producer.id !== entry.producer.id ||
    confirmation.producer.revision !== entry.producer.revision
  ) {
    return yield* new AdoptionError({
      code: "producer_drift",
      message: "Execution source implementation producer drifted after preview; old grant does not authorize new code",
    })
  }
  const expectedToken = computeAdoptionToken({
    sessionID: session.id,
    planDigest: digests.planDigest,
    executionDigest: digests.executionDigest,
    locationDirectory: session.location.directory,
    locationWorkspaceID: session.location.workspaceID,
    selectionKey,
    sourceID: entry.id,
    contributionID: entry.contributionID,
    producerID: entry.producer.id,
    producerRevision: entry.producer.revision,
    connectionKey,
  })
  if (confirmation.token !== expectedToken) {
    return yield* new AdoptionError({
      code: "invalid_token",
      message: "Source adoption confirmation token is invalid for this Session and executionDigest",
    })
  }

  const now = Date.now()
  const recordID = `sadopt_${now}_${Math.random().toString(36).slice(2, 8)}`
  yield* db
    .insert(SessionSourceAdoptionTable)
    .values({
      id: recordID,
      session_id: session.id,
      plan_digest: digests.planDigest,
      execution_digest: digests.executionDigest,
      location_directory: session.location.directory,
      location_workspace_id: session.location.workspaceID ?? null,
      selection_key: selectionKey,
      source_id: entry.id,
      contribution_id: entry.contributionID,
      producer: { id: entry.producer.id, revision: entry.producer.revision },
      connection_key: connectionKey,
      capabilities: ["persistentSession", "cancel"],
      time_created: now,
    })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)

  return {
    id: recordID,
    sessionID: session.id,
    planDigest: digests.planDigest,
    executionDigest: digests.executionDigest,
    location: session.location,
    selectionKey,
    sourceID: entry.id,
    contributionID: entry.contributionID,
    producer: entry.producer,
    connectionKey,
    capabilities: ["persistentSession", "cancel"],
    createdAt: now,
  }
})
