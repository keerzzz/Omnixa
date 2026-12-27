import type { Types } from "effect"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type { LocalPackage } from "@omnixa/schema/local-package"

/** Static UI eligibility only. Main confirms exact target/digest and Server owns execution admission. */
export function packageInstallAction(
  preview: GuiExtension.Preview,
  approved: readonly string[] | undefined,
  lifecycle: boolean,
  status?: Pick<LocalPackage.Status, "desktop" | "packages">,
): "install" | "approve" | "conflict" | undefined {
  const manifest = preview.manifest

  if (lifecycle && (manifest.main || manifest.renderer)) return undefined

  if (
    status &&
    [...status.desktop, ...status.packages].some((row) =>
      [row.selected, row.candidate, row.recovery].some(
        (release) =>
          release?.id === manifest.id &&
          release.version === manifest.version &&
          release.digest !== preview.contentDigest,
      ),
    )
  )
    return "conflict"

  if (GuiExtension.installable(preview, approved)) return "install"

  if (
    !lifecycle ||
    preview.installedVersion ||
    manifest.schema !== "omnixa.local-package/1" ||
    !GuiExtension.executableKind(manifest) ||
    preview.issues?.length !== 1 ||
    preview.issues[0] !== "executable"
  )
    return undefined

  return "approve"
}

export interface PendingWindowConflict {
  readonly currentVersion: string
  readonly targetVersion: string
}

export interface PendingControlModel {
  readonly needsApproval: boolean
  readonly canResume: boolean
  readonly restoreRelease?: LocalPackage.Release
  readonly restoreBlockedRelease?: LocalPackage.Release
  readonly disableRelease?: LocalPackage.Release
  readonly removeRelease?: LocalPackage.Release
  readonly waitingForWindow: boolean
  readonly windowConflict?: PendingWindowConflict
  readonly error?: string
}

function parseWindowConflictError(error?: string): PendingWindowConflict | undefined {
  if (!error) return undefined
  const match = /^window_version_conflict:([^:]+):([^:]+)$/.exec(error)

  if (!match) return undefined

  return { currentVersion: match[1], targetVersion: match[2] }
}

/**
 * Resolves the exact recovery, retry, and withdrawal actions allowed for a pending operation.
 * Ensures failed switches and restores always retain an exit path (eligible restore A and/or disable).
 */
export function resolvePendingControls(
  item: LocalPackage.Command,
  desktop: LocalPackage.Selection | undefined,
  approved: readonly string[] | undefined,
  windowConflicts?: readonly LocalPackage.WindowConflict[],
  nativeConfirmation = false,
): PendingControlModel {
  const candidates = [desktop?.selected, desktop?.candidate, desktop?.recovery, item.before?.selected]
  const pendingRelease = candidates.find((release) => release?.digest === item.digest)

  const needsApproval = (() => {
    if (item.action === "disable" || item.action === "remove" || GuiExtension.isApprovedDigest(item.digest, approved))
      return false

    if (pendingRelease) return GuiExtension.isExecutableCapabilities(pendingRelease.capabilities)

    return candidates.some((entry) => entry && GuiExtension.isExecutableCapabilities(entry.capabilities))
  })()

  const prior = item.action === "switch" ? item.before?.selected : undefined

  const priorEligible =
    prior !== undefined &&
    (nativeConfirmation ||
      !GuiExtension.isExecutableCapabilities(prior.capabilities) ||
      GuiExtension.isApprovedDigest(prior.digest, approved))

  const disableTarget =
    desktop?.selected.digest === item.digest
      ? desktop.selected
      : item.action === "enable"
        ? undefined
        : (pendingRelease ?? item.before?.selected)

  const canDisable = item.action === "enable" || item.action === "switch" || item.action === "restore"
  const canRemoveFirstInstall = item.action === "install" && !item.before && desktop?.selected.digest === item.digest
  const liveConflict = windowConflicts?.find((entry) => entry.id === item.id && entry.targetDigest === item.digest)

  const windowConflict = liveConflict
    ? { currentVersion: liveConflict.currentVersion, targetVersion: liveConflict.targetVersion }
    : parseWindowConflictError(item.error)

  const controls: Types.Mutable<PendingControlModel> = {
    needsApproval,
    canResume: nativeConfirmation || !needsApproval,
    waitingForWindow: item.phase === "window",
  }

  if (prior && priorEligible) controls.restoreRelease = prior

  if (prior && !priorEligible) controls.restoreBlockedRelease = prior

  if (canDisable && disableTarget) controls.disableRelease = disableTarget

  if (canRemoveFirstInstall && desktop?.selected) controls.removeRelease = desktop.selected

  if (windowConflict) controls.windowConflict = windowConflict

  if (item.error) controls.error = item.error

  return controls
}

/** Applies a window revocation event to the current status snapshot without wiping unrelated packages or new digests. */
export function applyRevocationToStatus(
  current: LocalPackage.Status | undefined,
  packageID?: string,
  revokedDigest?: string,
): LocalPackage.Status | undefined {
  if (!current) return current

  if (packageID === undefined) return { ...current, mounted: [] }

  if (revokedDigest !== undefined) {
    return {
      ...current,
      mounted: (current.mounted ?? []).filter((digest) => digest !== revokedDigest),
    }
  }

  const digests = new Set(
    current.desktop
      .filter((row) => row.selected.id === packageID)
      .flatMap((row) =>
        [row.selected.digest, row.candidate?.digest, row.recovery?.digest].filter(
          (digest): digest is string => digest !== undefined,
        ),
      ),
  )

  return {
    ...current,
    mounted: (current.mounted ?? []).filter((digest) => !digests.has(digest)),
  }
}
