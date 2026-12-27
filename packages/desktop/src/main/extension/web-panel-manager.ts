import { createHash } from "node:crypto"
import { and, asc, eq, inArray, sql } from "drizzle-orm"
import { Option, Schema } from "effect"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type { Database } from "../storage/database"
import {
  webPanelActivation,
  webPanelArtifact,
  webPanelArtifactFile,
  webPanelGrant,
  webPanelStorage,
} from "../storage/schema"
import { ExtensionError } from "./error"
import { inspectWebPanelArchive } from "./web-panel-archive"
import {
  buildWebPanelConfirmDialog,
  type WebPanelConfirmFn,
  type WebPanelConfirmRequest,
  type WebPanelConfirmTarget,
} from "./web-panel-confirmation"

const parseStorageValue = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))

export const WEB_PANEL_STORAGE_LIMITS = {
  maxKeyLength: 128,
  maxValueBytes: 64 * 1024,
  maxDigestBytes: 1024 * 1024,
  maxExtensionBytes: 2 * 1024 * 1024,
} as const

export type WebPanelMountDescriptor = {
  readonly extensionId: string
  readonly contentDigest: string
  readonly revision: number
}

export type WebPanelMountHooks = {
  readonly mount?: (descriptor: WebPanelMountDescriptor) => Promise<void> | void
  readonly teardown?: (descriptor: WebPanelMountDescriptor) => Promise<void> | void
}

export type WebPanelEnableResult =
  | {
      readonly status: "ready"
      readonly extensionId: string
      readonly contentDigest: string
      readonly revision: number
    }
  | {
      readonly status: "pending_mount"
      readonly extensionId: string
      readonly contentDigest: string
      readonly revision: number
    }
  | {
      readonly status: "discarded"
      readonly extensionId: string
      readonly contentDigest: string
      readonly revision: number
    }
  | {
      readonly status: "rolled_back"
      readonly extensionId: string
      readonly failedDigest: string
      readonly activeDigest: string
      readonly revision: number
      readonly error: string
    }
  | {
      readonly status: "blocked"
      readonly extensionId: string
      readonly failedDigest: string
      readonly revision: number
      readonly error: string
    }

export type WebPanelPurgePreview = {
  readonly extensionId: string
  readonly contentDigest: string
  readonly keyCount: number
  readonly totalBytes: number
  readonly snapshotDigest: string
}

/** Immutable metadata of one installed `management_page` artifact, keyed by `(extensionID, management.page)`. */
export type WebPanelManagementSurface = {
  readonly extensionId: string
  readonly contentDigest: string
  readonly version: string
  readonly page: string
  readonly server: GuiExtension.WebPanelManagement["server"]
  readonly rpc: GuiExtension.WebPanelManagement["rpc"]
}

export type WebPanelManagerOptions = {
  readonly reserved?: (id: string) => boolean
  readonly confirm: WebPanelConfirmFn
}

type ActivationSnapshot = {
  readonly exists: boolean
  readonly activeDigest: string | null
  readonly previousDigest: string | null
  readonly enabled: number
  readonly revision: number
}

type GrantSnapshot = {
  readonly exists: boolean
  readonly grantedAt: number | null
  readonly revokedAt: number | null
  readonly grantedCapabilitiesJson: string | null
}

const decodeStoredManifest = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.WebPanelManifest), {
  onExcessProperty: "error",
})

const decodeCapabilities = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(GuiExtension.WebPanelCapability)),
)

/**
 * G01-a isolated Web Panel lifecycle, trust-confirmation, rollback state machine, and digest-isolated storage owner.
 * `omnixa.gui-extension/2` is admitted in packaged builds after explicit capability authorization; manifests are
 * strictly parsed without a `main` field and legacy `/1`/Electron-main gating stays outside this track.
 */
export function createWebPanelManager(db: Database, options: WebPanelManagerOptions) {
  const queues = new Map<string, Promise<unknown>>()
  const revocationEpochs = new Map<string, number>()

  const digestKey = (extensionId: string, contentDigest: string) => `${extensionId}\0${contentDigest}`

  const getRevocationEpoch = (extensionId: string, contentDigest: string) =>
    revocationEpochs.get(digestKey(extensionId, contentDigest)) ?? 0

  const bumpRevocationEpoch = (extensionId: string, contentDigest: string) => {
    const key = digestKey(extensionId, contentDigest)
    revocationEpochs.set(key, (revocationEpochs.get(key) ?? 0) + 1)
  }

  const invokeMount = async (
    mount: NonNullable<WebPanelMountHooks["mount"]>,
    descriptor: WebPanelMountDescriptor,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> => {
    try {
      await mount(descriptor)

      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  const assertAllowedId = (id: string) => {
    if (GuiExtension.isReservedWebPanelId(id) || options.reserved?.(id)) throw new ExtensionError("reserved")
  }

  /**
   * One extension may register at most one management page, and its slot cannot flip between
   * `side_panel` and `management_page` across installed versions.
   */
  const assertSurfaceCompatible = (
    extensionId: string,
    contentDigest: string,
    manifest: GuiExtension.WebPanelManifest,
  ) => {
    const rows = db.select().from(webPanelArtifact).where(eq(webPanelArtifact.extension_id, extensionId)).all()

    for (const row of rows) {
      if (row.content_digest === contentDigest) continue
      const decoded = decodeStoredManifest(row.manifest_json)

      if (Option.isNone(decoded)) continue
      const other = decoded.value

      if ((other.webPanel.slot === "management_page") !== (manifest.webPanel.slot === "management_page")) {
        throw new ExtensionError("invalidManifest", {
          message: "An extension cannot mix side_panel and management_page slots across versions.",
        })
      }

      if (manifest.webPanel.slot === "management_page" && other.management?.page !== manifest.management?.page) {
        throw new ExtensionError("invalidManifest", {
          message: "An extension may register at most one management.page across versions.",
        })
      }
    }
  }

  const enqueue = <A>(extensionId: string, run: () => Promise<A> | A): Promise<A> => {
    const previous = queues.get(extensionId) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(run)
    queues.set(extensionId, next)

    const cleanup = () => {
      if (queues.get(extensionId) === next) queues.delete(extensionId)
    }

    void next.then(cleanup, cleanup)

    return next
  }

  const requireConfirmation = async (request: WebPanelConfirmRequest) => {
    if (!request.target.isValid()) throw new ExtensionError("aborted", { message: "Target window is unavailable." })
    const dialog = buildWebPanelConfirmDialog(request)
    const accepted = await options.confirm(request, dialog)

    if (!accepted) throw new ExtensionError("aborted", { message: "Operation canceled by user." })

    if (!request.target.isValid())
      throw new ExtensionError("contentChanged", { message: "Target changed during confirmation." })
  }

  const getActivation = (extensionId: string) =>
    db.select().from(webPanelActivation).where(eq(webPanelActivation.extension_id, extensionId)).get()

  const captureActivation = (extensionId: string): ActivationSnapshot => {
    const row = getActivation(extensionId)

    if (!row) {
      return {
        exists: false,
        activeDigest: null,
        previousDigest: null,
        enabled: 0,
        revision: 0,
      }
    }

    return {
      exists: true,
      activeDigest: row.active_digest,
      previousDigest: row.previous_digest,
      enabled: row.enabled,
      revision: row.revision,
    }
  }

  const sameActivation = (a: ActivationSnapshot, b: ActivationSnapshot) =>
    a.exists === b.exists &&
    a.activeDigest === b.activeDigest &&
    a.previousDigest === b.previousDigest &&
    a.enabled === b.enabled &&
    a.revision === b.revision

  const getArtifact = (extensionId: string, contentDigest: string) =>
    db
      .select()
      .from(webPanelArtifact)
      .where(and(eq(webPanelArtifact.extension_id, extensionId), eq(webPanelArtifact.content_digest, contentDigest)))
      .get()

  const getGrant = (extensionId: string, contentDigest: string) =>
    db
      .select()
      .from(webPanelGrant)
      .where(and(eq(webPanelGrant.extension_id, extensionId), eq(webPanelGrant.content_digest, contentDigest)))
      .get()

  const captureGrant = (extensionId: string, contentDigest: string): GrantSnapshot => {
    const row = getGrant(extensionId, contentDigest)

    if (!row) {
      return {
        exists: false,
        grantedAt: null,
        revokedAt: null,
        grantedCapabilitiesJson: null,
      }
    }

    return {
      exists: true,
      grantedAt: row.granted_at,
      revokedAt: row.revoked_at,
      grantedCapabilitiesJson: row.granted_capabilities_json,
    }
  }

  const sameGrant = (a: GrantSnapshot, b: GrantSnapshot) =>
    a.exists === b.exists &&
    a.grantedAt === b.grantedAt &&
    a.revokedAt === b.revokedAt &&
    a.grantedCapabilitiesJson === b.grantedCapabilitiesJson

  const verifyArtifactIntegrity = (extensionId: string, contentDigest: string) => {
    const artifact = getArtifact(extensionId, contentDigest)

    if (!artifact)
      throw new ExtensionError("notFound", { message: `Artifact ${extensionId}@${contentDigest} not found.` })
    const decoded = decodeStoredManifest(artifact.manifest_json)

    if (Option.isNone(decoded)) throw new ExtensionError("invalidManifest")
    const manifest = decoded.value

    if (manifest.id !== extensionId || manifest.version !== artifact.version) {
      throw new ExtensionError("contentChanged", {
        message: `Stored manifest identity mismatch for ${extensionId}@${contentDigest}`,
      })
    }

    const manifestFile = db
      .select()
      .from(webPanelArtifactFile)
      .where(
        and(
          eq(webPanelArtifactFile.extension_id, extensionId),
          eq(webPanelArtifactFile.content_digest, contentDigest),
          eq(webPanelArtifactFile.path, "manifest.json"),
        ),
      )
      .get()

    if (!manifestFile) throw new ExtensionError("invalidManifest", { message: "manifest.json" })
    const actualManifestSha256 = createHash("sha256").update(manifestFile.data).digest("hex")

    if (actualManifestSha256 !== manifestFile.sha256 || manifestFile.data.byteLength !== manifestFile.byte_length) {
      throw new ExtensionError("contentChanged", {
        message: "Manifest integrity mismatch for manifest.json",
      })
    }

    const decodedFileManifest = decodeStoredManifest(manifestFile.data.toString("utf8"))

    if (Option.isNone(decodedFileManifest)) throw new ExtensionError("invalidManifest")

    const canonicalStored = JSON.stringify({
      ...manifest,
      capabilities: [...GuiExtension.normalizeWebPanelCapabilities(manifest.capabilities)],
    })

    const canonicalArchived = JSON.stringify({
      ...decodedFileManifest.value,
      capabilities: [...GuiExtension.normalizeWebPanelCapabilities(decodedFileManifest.value.capabilities)],
    })

    if (canonicalStored !== canonicalArchived) {
      throw new ExtensionError("contentChanged", {
        message: "Stored manifest does not match archived manifest.json.",
      })
    }

    const entryFile = db
      .select()
      .from(webPanelArtifactFile)
      .where(
        and(
          eq(webPanelArtifactFile.extension_id, extensionId),
          eq(webPanelArtifactFile.content_digest, contentDigest),
          eq(webPanelArtifactFile.path, manifest.webPanel.entry),
        ),
      )
      .get()

    if (!entryFile) throw new ExtensionError("missingEntry", { message: manifest.webPanel.entry })
    const actualSha256 = createHash("sha256").update(entryFile.data).digest("hex")

    if (actualSha256 !== entryFile.sha256 || entryFile.data.byteLength !== entryFile.byte_length)
      throw new ExtensionError("contentChanged", {
        message: `Entry integrity mismatch for ${manifest.webPanel.entry}`,
      })

    return { artifact, manifest, canonicalManifestJson: canonicalStored }
  }

  const hasValidGrant = (
    extensionId: string,
    contentDigest: string,
    required: readonly GuiExtension.WebPanelCapability[],
  ) => {
    const grant = getGrant(extensionId, contentDigest)

    if (!grant || grant.revoked_at !== null) return false
    const decoded = decodeCapabilities(grant.granted_capabilities_json)

    if (Option.isNone(decoded)) return false
    const granted = new Set(decoded.value)

    return required.every((cap) => granted.has(cap))
  }

  const inspectRecoverableDigest = (extensionId: string, digest: string | null) => {
    if (!digest) return undefined

    try {
      const { manifest } = verifyArtifactIntegrity(extensionId, digest)
      const requiredCaps = GuiExtension.normalizeWebPanelCapabilities(manifest.capabilities)

      if (!hasValidGrant(extensionId, digest, requiredCaps)) return undefined

      return { digest, requiredCaps, manifest }
    } catch {
      return undefined
    }
  }

  const extensionStorageBytes = (extensionId: string) =>
    db
      .select({ total: sql<number>`coalesce(sum(${webPanelStorage.byte_length}), 0)` })
      .from(webPanelStorage)
      .where(eq(webPanelStorage.extension_id, extensionId))
      .get()?.total ?? 0

  const digestStorageBytes = (extensionId: string, contentDigest: string) =>
    db
      .select({ total: sql<number>`coalesce(sum(${webPanelStorage.byte_length}), 0)` })
      .from(webPanelStorage)
      .where(and(eq(webPanelStorage.extension_id, extensionId), eq(webPanelStorage.content_digest, contentDigest)))
      .get()?.total ?? 0

  const assertStorageKey = (key: string) => {
    if (key.length < 1 || key.length > WEB_PANEL_STORAGE_LIMITS.maxKeyLength)
      throw new ExtensionError("input", {
        message: `Storage key length must be 1..${WEB_PANEL_STORAGE_LIMITS.maxKeyLength}.`,
      })
  }

  const assertStorageCapability = (extensionId: string, contentDigest: string) => {
    if (!hasValidGrant(extensionId, contentDigest, ["panel.storage"]))
      throw new ExtensionError("unavailable", { message: "panel.storage capability is not granted for this digest." })
  }

  const computeStorageSnapshot = (extensionId: string, contentDigest: string, keys?: readonly string[]) => {
    const rows =
      keys !== undefined
        ? keys.length === 0
          ? []
          : db
              .select()
              .from(webPanelStorage)
              .where(
                and(
                  eq(webPanelStorage.extension_id, extensionId),
                  eq(webPanelStorage.content_digest, contentDigest),
                  inArray(webPanelStorage.key, [...keys]),
                ),
              )
              .orderBy(asc(webPanelStorage.key))
              .all()
        : db
            .select()
            .from(webPanelStorage)
            .where(
              and(eq(webPanelStorage.extension_id, extensionId), eq(webPanelStorage.content_digest, contentDigest)),
            )
            .orderBy(asc(webPanelStorage.key))
            .all()

    const hash = createHash("sha256")
    let totalBytes = 0

    for (const row of rows) {
      totalBytes += row.byte_length
      hash.update(JSON.stringify([row.key, row.byte_length, row.value_json]))
      hash.update("\n")
    }

    return {
      rows,
      keyCount: rows.length,
      totalBytes,
      snapshotDigest: hash.digest("hex"),
    }
  }

  const previewPurgeStorage = (extensionId: string, contentDigest: string): WebPanelPurgePreview => {
    const snapshot = computeStorageSnapshot(extensionId, contentDigest)

    return {
      extensionId,
      contentDigest,
      keyCount: snapshot.keyCount,
      totalBytes: snapshot.totalBytes,
      snapshotDigest: snapshot.snapshotDigest,
    }
  }

  const settleMountFailure = async (
    extensionId: string,
    failedDigest: string,
    expectedRevision: number,
    candidatePrevious: string | null | undefined,
    errorMessage: string,
    target: WebPanelConfirmTarget,
    hooks?: WebPanelMountHooks,
  ): Promise<WebPanelEnableResult> => {
    const descriptorB: WebPanelMountDescriptor = {
      extensionId,
      contentDigest: failedDigest,
      revision: expectedRevision,
    }

    const rollbackAction = await enqueue(extensionId, async () => {
      const latest = getActivation(extensionId)

      const stillCurrent =
        latest?.active_digest === failedDigest && latest.revision === expectedRevision && latest.enabled === 1

      if (!stillCurrent) {
        return {
          kind: "discarded" as const,
          revision: latest?.revision ?? expectedRevision,
        }
      }

      await hooks?.teardown?.(descriptorB)

      const previousDigest = candidatePrevious === undefined ? (latest.previous_digest ?? null) : candidatePrevious
      const candidateA = previousDigest !== failedDigest ? previousDigest : null
      const recoverableA = target.isValid() ? inspectRecoverableDigest(extensionId, candidateA) : undefined

      if (recoverableA) {
        const r2 = expectedRevision + 1
        db.update(webPanelActivation)
          .set({ active_digest: recoverableA.digest, enabled: 1, revision: r2 })
          .where(eq(webPanelActivation.extension_id, extensionId))
          .run()

        return {
          kind: "recover" as const,
          activeDigest: recoverableA.digest,
          requiredCapsA: recoverableA.requiredCaps,
          revision: r2,
        }
      }

      const blockedRevision = expectedRevision + 1
      db.update(webPanelActivation)
        .set({ enabled: 0, revision: blockedRevision })
        .where(eq(webPanelActivation.extension_id, extensionId))
        .run()

      return {
        kind: "blocked" as const,
        revision: blockedRevision,
      }
    })

    if (rollbackAction.kind === "discarded") {
      return {
        status: "discarded",
        extensionId,
        contentDigest: failedDigest,
        revision: rollbackAction.revision,
      }
    }

    if (rollbackAction.kind === "blocked") {
      return {
        status: "blocked",
        extensionId,
        failedDigest,
        revision: rollbackAction.revision,
        error: errorMessage,
      }
    }

    if (!hooks?.mount) {
      return {
        status: "rolled_back",
        extensionId,
        failedDigest,
        activeDigest: rollbackAction.activeDigest,
        revision: rollbackAction.revision,
        error: errorMessage,
      }
    }

    // F3: Apply the exact same mount-settlement and failure-blocking contract to recovery A / r2.
    const descriptorA: WebPanelMountDescriptor = {
      extensionId,
      contentDigest: rollbackAction.activeDigest,
      revision: rollbackAction.revision,
    }

    const recoveryOutcome = await invokeMount(hooks.mount, descriptorA)

    if (recoveryOutcome.ok) {
      return enqueue(extensionId, async (): Promise<WebPanelEnableResult> => {
        const latest = getActivation(extensionId)

        const stillOnRecovery =
          latest?.active_digest === rollbackAction.activeDigest &&
          latest.revision === rollbackAction.revision &&
          latest.enabled === 1 &&
          hasValidGrant(extensionId, rollbackAction.activeDigest, rollbackAction.requiredCapsA) &&
          target.isValid()

        if (stillOnRecovery) {
          return {
            status: "rolled_back",
            extensionId,
            failedDigest,
            activeDigest: rollbackAction.activeDigest,
            revision: rollbackAction.revision,
            error: errorMessage,
          }
        }

        await hooks.teardown?.(descriptorA)

        return {
          status: "discarded",
          extensionId,
          contentDigest: rollbackAction.activeDigest,
          revision: latest?.revision ?? rollbackAction.revision,
        }
      })
    }

    const recoveryErrorMessage = recoveryOutcome.error

    return enqueue(extensionId, async (): Promise<WebPanelEnableResult> => {
      await hooks.teardown?.(descriptorA)
      const latest = getActivation(extensionId)

      const stillOnRecovery =
        latest?.active_digest === rollbackAction.activeDigest &&
        latest.revision === rollbackAction.revision &&
        latest.enabled === 1

      if (!stillOnRecovery) {
        return {
          status: "discarded",
          extensionId,
          contentDigest: rollbackAction.activeDigest,
          revision: latest?.revision ?? rollbackAction.revision,
        }
      }

      const blockedRevision = rollbackAction.revision + 1
      db.update(webPanelActivation)
        .set({ enabled: 0, revision: blockedRevision })
        .where(eq(webPanelActivation.extension_id, extensionId))
        .run()

      return {
        status: "blocked",
        extensionId,
        failedDigest,
        revision: blockedRevision,
        error: `${errorMessage}; rollback failed: ${recoveryErrorMessage}`,
      }
    })
  }

  const runActivation = async (
    extensionId: string,
    contentDigest: string,
    target: WebPanelConfirmTarget,
    mode: "enable" | "authorize_and_enable",
    hooks?: WebPanelMountHooks,
  ): Promise<WebPanelEnableResult> => {
    assertAllowedId(extensionId)

    const { manifest, canonicalManifestJson: capturedManifestJson } = verifyArtifactIntegrity(
      extensionId,
      contentDigest,
    )

    assertSurfaceCompatible(extensionId, contentDigest, manifest)
    const capabilities = GuiExtension.normalizeWebPanelCapabilities(manifest.capabilities)
    const capturedCapabilitiesJson = JSON.stringify(capabilities)

    if (mode === "enable" && !hasValidGrant(extensionId, contentDigest, capabilities)) {
      throw new ExtensionError("unavailable", {
        message: "Artifact lacks an active grant covering its capabilities.",
      })
    }

    // Capture activation, grant, and per-digest revocation epoch BEFORE awaiting native confirmation.
    const capturedActivation = captureActivation(extensionId)
    const capturedGrant = captureGrant(extensionId, contentDigest)
    const capturedRevocationEpoch = getRevocationEpoch(extensionId, contentDigest)

    await requireConfirmation({
      action: mode,
      extensionId,
      version: manifest.version,
      contentDigest,
      capabilities,
      target,
    })

    // Phase 1 + 2 inside serial queue: verify unchanged snapshots & integrity, then atomically commit r0 -> r1.
    const commitOutcome = await enqueue(extensionId, () => {
      if (!target.isValid()) throw new ExtensionError("contentChanged", { message: "Target is no longer valid." })
      const verified = verifyArtifactIntegrity(extensionId, contentDigest)
      const requiredCaps = GuiExtension.normalizeWebPanelCapabilities(verified.manifest.capabilities)

      if (
        verified.canonicalManifestJson !== capturedManifestJson ||
        JSON.stringify(requiredCaps) !== capturedCapabilitiesJson
      ) {
        throw new ExtensionError("contentChanged", {
          message: "Artifact manifest or capabilities changed during confirmation.",
        })
      }

      const currentActivation = captureActivation(extensionId)
      const currentGrant = captureGrant(extensionId, contentDigest)
      const currentRevocationEpoch = getRevocationEpoch(extensionId, contentDigest)

      if (
        !sameActivation(currentActivation, capturedActivation) ||
        !sameGrant(currentGrant, capturedGrant) ||
        currentRevocationEpoch !== capturedRevocationEpoch
      ) {
        return {
          kind: "discarded" as const,
          revision: currentActivation.revision,
        }
      }

      if (mode === "enable" && !hasValidGrant(extensionId, contentDigest, capabilities)) {
        throw new ExtensionError("unavailable", {
          message: "Artifact lacks an active grant covering its capabilities.",
        })
      }

      const r0 = capturedActivation.revision
      const previousActive = capturedActivation.enabled === 1 ? capturedActivation.activeDigest : null
      const r1 = r0 + 1
      const timestamp = Date.now()

      db.transaction((tx) => {
        if (mode === "authorize_and_enable") {
          tx.insert(webPanelGrant)
            .values({
              extension_id: extensionId,
              content_digest: contentDigest,
              granted_capabilities_json: capturedCapabilitiesJson,
              granted_at: timestamp,
              revoked_at: null,
            })
            .onConflictDoUpdate({
              target: [webPanelGrant.extension_id, webPanelGrant.content_digest],
              set: {
                granted_capabilities_json: capturedCapabilitiesJson,
                granted_at: timestamp,
                revoked_at: null,
              },
            })
            .run()
        }

        const nextPrevious =
          previousActive && previousActive !== contentDigest ? previousActive : capturedActivation.previousDigest

        tx.insert(webPanelActivation)
          .values({
            extension_id: extensionId,
            active_digest: contentDigest,
            previous_digest: nextPrevious,
            enabled: 1,
            revision: r1,
          })
          .onConflictDoUpdate({
            target: webPanelActivation.extension_id,
            set: {
              active_digest: contentDigest,
              previous_digest: nextPrevious,
              enabled: 1,
              revision: r1,
            },
          })
          .run()
      })

      return {
        kind: "committed" as const,
        r1,
        previousActive,
        requiredCaps,
      }
    })

    if (commitOutcome.kind === "discarded") {
      return {
        status: "discarded",
        extensionId,
        contentDigest,
        revision: commitOutcome.revision,
      }
    }

    // F4: Without an actual mount implementation, enabled=1 expresses intent only; never report runtime `ready`.
    if (!hooks?.mount) {
      return {
        status: "pending_mount",
        extensionId,
        contentDigest,
        revision: commitOutcome.r1,
      }
    }

    // Phase 3 outside serial queue: mount only after r1 is committed, allowing concurrent disable/revoke to interleave.
    const descriptorB: WebPanelMountDescriptor = {
      extensionId,
      contentDigest,
      revision: commitOutcome.r1,
    }

    const mountOutcome = await invokeMount(hooks.mount, descriptorB)

    // Phase 4: settle B mount success only if still on B / r1 with valid grant and target.
    if (mountOutcome.ok) {
      return enqueue(extensionId, async (): Promise<WebPanelEnableResult> => {
        const latest = getActivation(extensionId)

        const stillCurrent =
          latest?.active_digest === contentDigest &&
          latest.revision === commitOutcome.r1 &&
          latest.enabled === 1 &&
          hasValidGrant(extensionId, contentDigest, commitOutcome.requiredCaps) &&
          target.isValid()

        if (stillCurrent) {
          return {
            status: "ready",
            extensionId,
            contentDigest,
            revision: commitOutcome.r1,
          }
        }

        await hooks.teardown?.(descriptorB)

        return {
          status: "discarded",
          extensionId,
          contentDigest,
          revision: latest?.revision ?? commitOutcome.r1,
        }
      })
    }

    // Phase 5: B mount failed; tear down B and either discard, roll back to A / r2, or enter blocked state.
    return settleMountFailure(
      extensionId,
      contentDigest,
      commitOutcome.r1,
      commitOutcome.previousActive,
      mountOutcome.error,
      target,
      hooks,
    )
  }

  return {
    /** Step 1: Read-only preview of local archive bytes. Zero DB writes, zero code execution. */
    async preview(source: Parameters<typeof inspectWebPanelArchive>[0]): Promise<GuiExtension.WebPanelPreview> {
      const archive = await inspectWebPanelArchive(source)
      assertAllowedId(archive.manifest.id)

      return {
        manifest: archive.manifest,
        contentDigest: archive.contentDigest,
        files: archive.files.map((file) => ({
          path: file.path,
          byteLength: file.byteLength,
          digest: file.sha256,
        })),
      }
    },

    /** Step 2 + 3: Re-parse frozen bytes, run native install confirmation, and register immutable disabled candidate. */
    async install(source: Parameters<typeof inspectWebPanelArchive>[0], target: WebPanelConfirmTarget) {
      const archive = await inspectWebPanelArchive(source)
      const id = archive.manifest.id
      assertAllowedId(id)
      assertSurfaceCompatible(id, archive.contentDigest, archive.manifest)

      await requireConfirmation({
        action: "install",
        extensionId: id,
        version: archive.manifest.version,
        contentDigest: archive.contentDigest,
        capabilities: archive.manifest.capabilities,
        target,
      })

      return enqueue(id, () => {
        if (!target.isValid()) throw new ExtensionError("contentChanged", { message: "Target is no longer valid." })

        const existing = getArtifact(id, archive.contentDigest)

        if (existing) {
          return {
            extensionId: id,
            contentDigest: archive.contentDigest,
            version: existing.version,
            alreadyInstalled: true,
          }
        }

        assertSurfaceCompatible(id, archive.contentDigest, archive.manifest)

        const timestamp = Date.now()
        db.transaction((tx) => {
          tx.insert(webPanelArtifact)
            .values({
              extension_id: id,
              content_digest: archive.contentDigest,
              version: archive.manifest.version,
              manifest_json: JSON.stringify(archive.manifest),
              installed_at: timestamp,
            })
            .run()

          for (const file of archive.files) {
            tx.insert(webPanelArtifactFile)
              .values({
                extension_id: id,
                content_digest: archive.contentDigest,
                path: file.path,
                sha256: file.sha256,
                byte_length: file.byteLength,
                data: file.data,
              })
              .run()
          }

          const activation = tx.select().from(webPanelActivation).where(eq(webPanelActivation.extension_id, id)).get()

          if (!activation) {
            tx.insert(webPanelActivation)
              .values({
                extension_id: id,
                active_digest: null,
                previous_digest: null,
                enabled: 0,
                revision: 1,
              })
              .run()
          }
        })

        return {
          extensionId: id,
          contentDigest: archive.contentDigest,
          version: archive.manifest.version,
          alreadyInstalled: false,
        }
      })
    },

    /** Step 4: Exact content-bound capability grant. Rejects stale confirmation if activation, grant, or manifest changed. */
    async authorize(extensionId: string, contentDigest: string, target: WebPanelConfirmTarget) {
      assertAllowedId(extensionId)

      const { manifest, canonicalManifestJson: capturedManifestJson } = verifyArtifactIntegrity(
        extensionId,
        contentDigest,
      )

      assertSurfaceCompatible(extensionId, contentDigest, manifest)
      const capabilities = GuiExtension.normalizeWebPanelCapabilities(manifest.capabilities)
      const capturedCapabilitiesJson = JSON.stringify(capabilities)
      const capturedActivation = captureActivation(extensionId)
      const capturedGrant = captureGrant(extensionId, contentDigest)
      const capturedRevocationEpoch = getRevocationEpoch(extensionId, contentDigest)

      await requireConfirmation({
        action: "authorize",
        extensionId,
        version: manifest.version,
        contentDigest,
        capabilities,
        target,
      })

      return enqueue(extensionId, () => {
        if (!target.isValid()) throw new ExtensionError("contentChanged", { message: "Target is no longer valid." })
        const verified = verifyArtifactIntegrity(extensionId, contentDigest)
        const currentCapabilities = GuiExtension.normalizeWebPanelCapabilities(verified.manifest.capabilities)

        if (
          verified.canonicalManifestJson !== capturedManifestJson ||
          JSON.stringify(currentCapabilities) !== capturedCapabilitiesJson
        ) {
          throw new ExtensionError("contentChanged", {
            message: "Artifact manifest or capabilities changed during authorization confirmation.",
          })
        }

        const currentActivation = captureActivation(extensionId)
        const currentGrant = captureGrant(extensionId, contentDigest)
        const currentRevocationEpoch = getRevocationEpoch(extensionId, contentDigest)

        if (
          !sameActivation(currentActivation, capturedActivation) ||
          !sameGrant(currentGrant, capturedGrant) ||
          currentRevocationEpoch !== capturedRevocationEpoch
        ) {
          throw new ExtensionError("contentChanged", {
            message: "Extension activation or grant state changed during authorization confirmation.",
          })
        }

        const timestamp = Date.now()
        db.insert(webPanelGrant)
          .values({
            extension_id: extensionId,
            content_digest: contentDigest,
            granted_capabilities_json: capturedCapabilitiesJson,
            granted_at: timestamp,
            revoked_at: null,
          })
          .onConflictDoUpdate({
            target: [webPanelGrant.extension_id, webPanelGrant.content_digest],
            set: {
              granted_capabilities_json: capturedCapabilitiesJson,
              granted_at: timestamp,
              revoked_at: null,
            },
          })
          .run()

        return { extensionId, contentDigest, capabilities, grantedAt: timestamp }
      })
    },

    /** Step 5 + 6: Enable an already-authorized digest with atomic r0 -> r1 commit and race-safe rollback. */
    enable(
      extensionId: string,
      contentDigest: string,
      target: WebPanelConfirmTarget,
      hooks?: WebPanelMountHooks,
    ): Promise<WebPanelEnableResult> {
      return runActivation(extensionId, contentDigest, target, "enable", hooks)
    },

    /** Combined dual-scope confirmation that explicitly authorizes and enables the exact digest. */
    authorizeAndEnable(
      extensionId: string,
      contentDigest: string,
      target: WebPanelConfirmTarget,
      hooks?: WebPanelMountHooks,
    ): Promise<WebPanelEnableResult> {
      return runActivation(extensionId, contentDigest, target, "authorize_and_enable", hooks)
    },

    /** Per-digest revocation: revoking candidate B never stops running A or bumps A's revision. */
    async revoke(extensionId: string, contentDigest: string, hooks?: WebPanelMountHooks) {
      return enqueue(extensionId, async () => {
        bumpRevocationEpoch(extensionId, contentDigest)
        const timestamp = Date.now()
        db.update(webPanelGrant)
          .set({ revoked_at: timestamp })
          .where(and(eq(webPanelGrant.extension_id, extensionId), eq(webPanelGrant.content_digest, contentDigest)))
          .run()

        const current = getActivation(extensionId)

        if (!current || current.active_digest !== contentDigest || current.enabled !== 1) {
          return {
            stoppedActive: false,
            revision: current?.revision ?? 0,
          }
        }

        const nextRevision = current.revision + 1
        db.update(webPanelActivation)
          .set({ enabled: 0, revision: nextRevision })
          .where(eq(webPanelActivation.extension_id, extensionId))
          .run()

        await hooks?.teardown?.({
          extensionId,
          contentDigest,
          revision: current.revision,
        })

        return {
          stoppedActive: true,
          revision: nextRevision,
        }
      })
    },

    /** Disables the active panel while retaining artifacts, grants, and web_panel_storage. */
    async disable(extensionId: string, hooks?: WebPanelMountHooks) {
      return enqueue(extensionId, async () => {
        const current = getActivation(extensionId)

        if (!current) return { revision: 0 }

        const wasEnabled = current.enabled === 1
        const activeDigest = current.active_digest
        const nextRevision = current.revision + 1

        db.update(webPanelActivation)
          .set({ enabled: 0, revision: nextRevision })
          .where(eq(webPanelActivation.extension_id, extensionId))
          .run()

        if (wasEnabled && activeDigest) {
          await hooks?.teardown?.({
            extensionId,
            contentDigest: activeDigest,
            revision: current.revision,
          })
        }

        return { revision: nextRevision }
      })
    },

    /** Removes unreferenced artifacts and grants while strictly retaining web_panel_storage. */
    async remove(extensionId: string, contentDigest?: string, hooks?: WebPanelMountHooks) {
      return enqueue(extensionId, async () => {
        const current = getActivation(extensionId)

        const stopsActive =
          current !== undefined &&
          current.enabled === 1 &&
          current.active_digest !== null &&
          (contentDigest === undefined || current.active_digest === contentDigest)

        const activeDigestToStop = stopsActive ? current.active_digest : null
        const previousRevision = current?.revision ?? 0

        db.transaction((tx) => {
          if (contentDigest !== undefined) {
            tx.delete(webPanelArtifactFile)
              .where(
                and(
                  eq(webPanelArtifactFile.extension_id, extensionId),
                  eq(webPanelArtifactFile.content_digest, contentDigest),
                ),
              )
              .run()
            tx.delete(webPanelArtifact)
              .where(
                and(eq(webPanelArtifact.extension_id, extensionId), eq(webPanelArtifact.content_digest, contentDigest)),
              )
              .run()
            tx.delete(webPanelGrant)
              .where(and(eq(webPanelGrant.extension_id, extensionId), eq(webPanelGrant.content_digest, contentDigest)))
              .run()

            if (current) {
              const affectsActive = current.active_digest === contentDigest
              const affectsPrevious = current.previous_digest === contentDigest

              if (affectsActive || affectsPrevious) {
                tx.update(webPanelActivation)
                  .set({
                    active_digest: affectsActive ? null : current.active_digest,
                    previous_digest: affectsPrevious ? null : current.previous_digest,
                    enabled: affectsActive ? 0 : current.enabled,
                    revision: affectsActive ? current.revision + 1 : current.revision,
                  })
                  .where(eq(webPanelActivation.extension_id, extensionId))
                  .run()
              }
            }

            return
          }

          tx.delete(webPanelArtifactFile).where(eq(webPanelArtifactFile.extension_id, extensionId)).run()
          tx.delete(webPanelArtifact).where(eq(webPanelArtifact.extension_id, extensionId)).run()
          tx.delete(webPanelGrant).where(eq(webPanelGrant.extension_id, extensionId)).run()

          if (current) {
            tx.update(webPanelActivation)
              .set({
                active_digest: null,
                previous_digest: null,
                enabled: 0,
                revision: stopsActive ? current.revision + 1 : current.revision,
              })
              .where(eq(webPanelActivation.extension_id, extensionId))
              .run()
          }
        })

        if (activeDigestToStop) {
          await hooks?.teardown?.({
            extensionId,
            contentDigest: activeDigestToStop,
            revision: previousRevision,
          })
        }
      })
    },

    /** Cold-start recovery: reconstructs pending mount descriptors from persisted activation + valid grants only. */
    restoreOnStartup() {
      const rows = db.select().from(webPanelActivation).where(eq(webPanelActivation.enabled, 1)).all()
      const pending: WebPanelMountDescriptor[] = []

      const blocked: {
        readonly extensionId: string
        readonly contentDigest: string | null
        readonly reason: string
      }[] = []

      for (const row of rows) {
        if (!row.active_digest) {
          blocked.push({ extensionId: row.extension_id, contentDigest: null, reason: "missing_active_digest" })
          continue
        }

        if (!inspectRecoverableDigest(row.extension_id, row.active_digest)) {
          blocked.push({
            extensionId: row.extension_id,
            contentDigest: row.active_digest,
            reason: "invalid_grant_or_integrity",
          })
          continue
        }

        pending.push({
          extensionId: row.extension_id,
          contentDigest: row.active_digest,
          revision: row.revision,
        })
      }

      return { pending, blocked }
    },

    /** Settles a deferred UI mount failure (from `pending_mount`) using the same r1 -> r2 / blocked state machine. */
    async reportMountFailure(
      extensionId: string,
      failedDigest: string,
      expectedRevision: number,
      target: WebPanelConfirmTarget,
      errorMessage: string,
      hooks?: WebPanelMountHooks,
    ): Promise<WebPanelEnableResult> {
      return settleMountFailure(extensionId, failedDigest, expectedRevision, undefined, errorMessage, target, hooks)
    },

    getActivation,

    /** Installed `management_page` artifacts derived from immutable artifact rows. */
    managementSurfaces(): readonly WebPanelManagementSurface[] {
      const rows = db.select().from(webPanelArtifact).all()
      const surfaces: WebPanelManagementSurface[] = []

      for (const row of rows) {
        const decoded = decodeStoredManifest(row.manifest_json)

        if (Option.isNone(decoded)) continue
        const manifest = decoded.value

        if (manifest.webPanel.slot !== "management_page" || !manifest.management) continue
        surfaces.push({
          extensionId: row.extension_id,
          contentDigest: row.content_digest,
          version: manifest.version,
          page: manifest.management.page,
          server: manifest.management.server,
          rpc: manifest.management.rpc,
        })
      }

      return surfaces
    },

    /** Only the requested, integrity-checked and granted version may supply a live binding. */
    managementSurface(extensionId: string, contentDigest: string) {
      return inspectRecoverableDigest(extensionId, contentDigest)?.manifest.management
    },

    storageGet(extensionId: string, contentDigest: string, key: string) {
      assertStorageCapability(extensionId, contentDigest)
      assertStorageKey(key)

      const row = db
        .select()
        .from(webPanelStorage)
        .where(
          and(
            eq(webPanelStorage.extension_id, extensionId),
            eq(webPanelStorage.content_digest, contentDigest),
            eq(webPanelStorage.key, key),
          ),
        )
        .get()

      if (!row) return undefined

      return parseStorageValue(row.value_json)
    },

    storageSet(extensionId: string, contentDigest: string, key: string, value: Schema.Json) {
      assertStorageCapability(extensionId, contentDigest)
      assertStorageKey(key)
      const valueJson = JSON.stringify(value)

      if (valueJson === undefined)
        throw new ExtensionError("input", { message: "Storage value must be JSON-serializable." })
      const byteLength = Buffer.byteLength(valueJson, "utf8")

      if (byteLength > WEB_PANEL_STORAGE_LIMITS.maxValueBytes)
        throw new ExtensionError("tooLarge", {
          message: `Storage value exceeds ${WEB_PANEL_STORAGE_LIMITS.maxValueBytes} bytes.`,
        })

      db.transaction((tx) => {
        const existing = tx
          .select({ byte_length: webPanelStorage.byte_length })
          .from(webPanelStorage)
          .where(
            and(
              eq(webPanelStorage.extension_id, extensionId),
              eq(webPanelStorage.content_digest, contentDigest),
              eq(webPanelStorage.key, key),
            ),
          )
          .get()

        const delta = byteLength - (existing?.byte_length ?? 0)
        const nextDigestBytes = digestStorageBytes(extensionId, contentDigest) + delta

        if (nextDigestBytes > WEB_PANEL_STORAGE_LIMITS.maxDigestBytes)
          throw new ExtensionError("tooLarge", { message: "Per-digest panel.storage quota exceeded." })
        const nextExtensionBytes = extensionStorageBytes(extensionId) + delta

        if (nextExtensionBytes > WEB_PANEL_STORAGE_LIMITS.maxExtensionBytes)
          throw new ExtensionError("tooLarge", { message: "Per-extension cross-digest panel.storage quota exceeded." })

        const timestamp = Date.now()
        tx.insert(webPanelStorage)
          .values({
            extension_id: extensionId,
            content_digest: contentDigest,
            key,
            value_json: valueJson,
            byte_length: byteLength,
            updated_at: timestamp,
          })
          .onConflictDoUpdate({
            target: [webPanelStorage.extension_id, webPanelStorage.content_digest, webPanelStorage.key],
            set: {
              value_json: valueJson,
              byte_length: byteLength,
              updated_at: timestamp,
            },
          })
          .run()
      })
    },

    storageDelete(extensionId: string, contentDigest: string, key: string) {
      assertStorageCapability(extensionId, contentDigest)
      assertStorageKey(key)
      db.delete(webPanelStorage)
        .where(
          and(
            eq(webPanelStorage.extension_id, extensionId),
            eq(webPanelStorage.content_digest, contentDigest),
            eq(webPanelStorage.key, key),
          ),
        )
        .run()
    },

    /** Explicit host-performed shallow key-value copy from A to B; fails & rolls back on quota overflow without deleting A. */
    async migrateStorage(
      extensionId: string,
      fromDigest: string,
      toDigest: string,
      target: WebPanelConfirmTarget,
      keys?: readonly string[],
    ) {
      if (fromDigest === toDigest)
        throw new ExtensionError("input", { message: "Source and target digests must differ." })
      assertStorageCapability(extensionId, toDigest)

      const capturedGrant = captureGrant(extensionId, toDigest)
      const capturedSource = computeStorageSnapshot(extensionId, fromDigest, keys)

      await requireConfirmation({
        action: "migrate_storage",
        extensionId,
        fromDigest,
        toDigest,
        keyCount: capturedSource.keyCount,
        totalBytes: capturedSource.totalBytes,
        target,
      })

      return enqueue(extensionId, () => {
        if (!target.isValid()) throw new ExtensionError("contentChanged", { message: "Target is no longer valid." })
        assertStorageCapability(extensionId, toDigest)

        const currentGrant = captureGrant(extensionId, toDigest)
        const currentSource = computeStorageSnapshot(extensionId, fromDigest, keys)

        if (!sameGrant(currentGrant, capturedGrant) || currentSource.snapshotDigest !== capturedSource.snapshotDigest) {
          throw new ExtensionError("contentChanged", {
            message: "Source storage or target grant changed during migration confirmation.",
          })
        }

        const timestamp = Date.now()
        db.transaction((tx) => {
          const existingTargetRows = tx
            .select({ key: webPanelStorage.key, byte_length: webPanelStorage.byte_length })
            .from(webPanelStorage)
            .where(and(eq(webPanelStorage.extension_id, extensionId), eq(webPanelStorage.content_digest, toDigest)))
            .all()

          const targetByKey = new Map(existingTargetRows.map((row) => [row.key, row.byte_length]))

          let delta = 0

          for (const row of currentSource.rows) {
            delta += row.byte_length - (targetByKey.get(row.key) ?? 0)
          }

          if (digestStorageBytes(extensionId, toDigest) + delta > WEB_PANEL_STORAGE_LIMITS.maxDigestBytes)
            throw new ExtensionError("tooLarge", {
              message: "Target digest panel.storage quota exceeded during migration.",
            })

          if (extensionStorageBytes(extensionId) + delta > WEB_PANEL_STORAGE_LIMITS.maxExtensionBytes)
            throw new ExtensionError("tooLarge", {
              message: "Cross-digest panel.storage quota exceeded during migration.",
            })

          for (const row of currentSource.rows) {
            tx.insert(webPanelStorage)
              .values({
                extension_id: extensionId,
                content_digest: toDigest,
                key: row.key,
                value_json: row.value_json,
                byte_length: row.byte_length,
                updated_at: timestamp,
              })
              .onConflictDoUpdate({
                target: [webPanelStorage.extension_id, webPanelStorage.content_digest, webPanelStorage.key],
                set: {
                  value_json: row.value_json,
                  byte_length: row.byte_length,
                  updated_at: timestamp,
                },
              })
              .run()
          }
        })

        return { copiedKeys: currentSource.keyCount, copiedBytes: currentSource.totalBytes }
      })
    },

    previewPurgeStorage,

    /** Independent explicit purge bound to the exact previewed dataset snapshot digest. */
    async purgeStorage(extensionId: string, contentDigest: string, target: WebPanelConfirmTarget) {
      const preview = previewPurgeStorage(extensionId, contentDigest)

      await requireConfirmation({
        action: "purge_storage",
        extensionId,
        contentDigest,
        keyCount: preview.keyCount,
        totalBytes: preview.totalBytes,
        target,
      })

      return enqueue(extensionId, () => {
        if (!target.isValid()) throw new ExtensionError("contentChanged", { message: "Target is no longer valid." })

        db.transaction((tx) => {
          const current = computeStorageSnapshot(extensionId, contentDigest)

          if (current.snapshotDigest !== preview.snapshotDigest) {
            throw new ExtensionError("contentChanged", {
              message: "Panel storage changed after purge preview; re-preview and confirm again.",
            })
          }

          tx.delete(webPanelStorage)
            .where(
              and(eq(webPanelStorage.extension_id, extensionId), eq(webPanelStorage.content_digest, contentDigest)),
            )
            .run()
        })

        return preview
      })
    },
  }
}

export type WebPanelManager = ReturnType<typeof createWebPanelManager>
