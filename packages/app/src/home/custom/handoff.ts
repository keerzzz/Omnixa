import { createSignal } from "solid-js"
import type { CompositionSnapshotV2 } from "@omnixa/client/promise"
import type { CustomProfile } from "@omnixa/schema/custom-profile"
import type { ServerScope } from "@/runtime/server/scope"
import { composeDraftFromProfile, composeDraftFromSnapshot, type ComposeDraft } from "./draft"

type StagedEdit = {
  scope: ServerScope
  directory: string
  key: string
  draft: ComposeDraft
  nonce: number
  /**
   * The saved Profile this handoff opened, when it came from one. Compose previews it as a Profile rather than as a
   * draft, so the user confirms exactly the saved path and revision that was handed over.
   */
  profile?: CustomProfile.Info
}

const [staged, setStaged] = createSignal<StagedEdit | undefined>(undefined)

let sequence = 0

/** Stages an editable Compose draft for its exact server and Location. */
export function stageComposeDraft(scope: ServerScope, directory: string, draft: ComposeDraft) {
  sequence += 1
  setStaged({ scope, directory, key: handoffKey(scope, directory), draft, nonce: sequence })
}

function handoffKey(scope: ServerScope, directory: string) {
  return `${scope}\u0000${directory}`
}

/**
 * Stages a read-only Session SnapshotV2 into a new Compose draft for the exact
 * server + Location without mutating the historical Session.
 */
export function stageComposeDraftFromSnapshot(scope: ServerScope, directory: string, snapshot: CompositionSnapshotV2) {
  sequence += 1
  setStaged({
    scope,
    directory,
    key: handoffKey(scope, directory),
    draft: composeDraftFromSnapshot(snapshot),
    nonce: sequence,
  })
}

/**
 * Stages a new unsaved Compose draft copied from a Session SnapshotV2 while decoupling any
 * original saved Profile path and CAS baseRevision so saving never overwrites or deletes it.
 */
export function stageNewComposeDraftFromSnapshot(
  scope: ServerScope,
  directory: string,
  snapshot: CompositionSnapshotV2,
) {
  const base = composeDraftFromSnapshot(snapshot)
  sequence += 1
  setStaged({
    scope,
    directory,
    key: handoffKey(scope, directory),
    draft: {
      ...base,
      kind: "new",
      profilePath: undefined,
      baseRevision: undefined,
      name: "",
      path: "",
      dirty: true,
      editVersion: 1,
    },
    nonce: sequence,
  })
}

/**
 * Stages a saved Custom Profile into a new Compose draft for the exact server + Location. The draft keeps the
 * Profile's path and revision, and the staged Profile travels with it so the preview resolves that saved Profile
 * instead of the draft's own temporary input.
 */
export function stageComposeDraftFromProfile(
  scope: ServerScope,
  directory: string,
  profile: CustomProfile.Info,
  agentNameByPath?: ReadonlyMap<string, string>,
) {
  sequence += 1
  setStaged({
    scope,
    directory,
    key: handoffKey(scope, directory),
    draft: composeDraftFromProfile(profile, agentNameByPath),
    nonce: sequence,
    profile,
  })
}

export function peekPendingComposeHandoff(scope: ServerScope) {
  const value = staged()

  if (!value || value.scope !== scope) return undefined

  return value
}

export function peekStagedComposeDraft(scope: ServerScope, directory: string) {
  const value = staged()

  if (!value || value.key !== handoffKey(scope, directory)) return undefined

  return value
}

export function clearStagedComposeDraft(nonce: number) {
  const value = staged()

  if (value?.nonce === nonce) setStaged(undefined)
}
