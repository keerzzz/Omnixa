/**
 * Host-internal contract between the renderer host (packages/app) and the main host (packages/desktop).
 * Extensions never use this directly; they use Ipc tokens.
 * Payloads are structured-clone values already encoded with the Ipc's schemas. The `ipc` fields name an Ipc by id.
 */

import type { Definition } from "./core"
import type { LocalPackage } from "@omnixa/schema/local-package"
import type { GuiExtension } from "@omnixa/schema/gui-extension"

/** One explicit desktop enable-state row. An absent row means there is no setting under that id. */
export interface EnableState {
  /** The extension id the user saved a setting under, including ids from before a rename. */
  readonly id: string
  /** The saved setting: true enables the extension; false disables it. */
  readonly enabled: boolean
}

/**
 * Resolves desktop enable state without changing stored rows. The current id wins, then legacy ids newest first;
 * no matching row means enabled. Both hosts use this rule, including a window's preload snapshot.
 *
 * @param definition - The current id and its optional earlier ids.
 * @param state - Explicit saved rows, or the manager's resolved list.
 * @returns Whether the extension is enabled.
 */
export function extensionEnabled(definition: Pick<Definition, "id" | "legacy">, state: readonly EnableState[]) {
  const row = [definition.id, ...(definition.legacy ?? [])]
    .map((id) => state.find((item) => item.id === id))
    .find((item) => item !== undefined)

  return row?.enabled ?? true
}

/** Where an embed sits in its window, as the renderer measured it. */
export interface BridgeLayout {
  /** The embed should be on screen. */
  readonly visible: boolean
  /** Its box in window pixels; absent while it is not laid out. */
  readonly bounds?: {
    /** Left edge. */
    readonly x: number
    /** Top edge. */
    readonly y: number
    /** Width. */
    readonly width: number
    /** Height. */
    readonly height: number
  }
  /** The window's content size the bounds were measured against. */
  readonly viewport?: {
    /** Content width in window pixels. */
    readonly width: number
    /** Content height in window pixels. */
    readonly height: number
  }
  /** RGBA of the backdrop the rounded corners show. */
  readonly background?: readonly [number, number, number, number]
  /** Radius of the bottom corners. */
  readonly radius?: number
  /** The rounded card's hairline ring, which the corner masks would otherwise paint over. */
  readonly border?: {
    /** RGBA of the ring. */
    readonly color: readonly [number, number, number, number]
    /** Ring width in window pixels. */
    readonly width: number
  }
}

/** An extension as the extension manager lists it. */
export interface Installed {
  /** The extension's id. */
  readonly id: string
  /** Its display name. */
  readonly name: string
  /** Its version; the app's version for built-ins. */
  readonly version: string
  /** Ships with the app. */
  readonly builtin: boolean
  /** The user has it enabled. */
  readonly enabled: boolean
  /** Changes when an installed archive is replaced or reloaded. */
  readonly revision?: string
  /** Why its main entry failed, if it did. */
  readonly error?: string
}

/**
 * A message main pushes to a window.
 * - `state`: an Ipc's new state for this window.
 * - `event`: an Ipc event.
 * - `available`: an Ipc's provider came or went.
 * - `extensions`: the installed list changed.
 * - `menubarItems`: the native menu's extension items changed.
 */
export type BridgeMessage =
  | {
      /** An Ipc's new state. */
      readonly type: "state"
      /** The Ipc's id. */
      readonly ipc: string
      /** The encoded state. */
      readonly state: unknown
    }
  | {
      /** An Ipc event. */
      readonly type: "event"
      /** The Ipc's id. */
      readonly ipc: string
      /** The event's name. */
      readonly name: string
      /** The encoded data. */
      readonly data: unknown
    }
  | {
      /** An Ipc's provider came or went. */
      readonly type: "available"
      /** The Ipc's id. */
      readonly ipc: string
      /** It is provided now. */
      readonly available: boolean
    }
  | {
      /** The installed list changed. */
      readonly type: "extensions"
      /** The new list. */
      readonly list: readonly Installed[]
    }
  | {
      /** The native menu's extension items changed. */
      readonly type: "menubarItems"
      /** The new items. */
      readonly items: readonly BridgeMenubarItem[]
    }

/** A `MenubarItem` as main publishes it to windows that draw their own menu. */
export interface BridgeMenubarItem {
  /** The menu it goes in. */
  readonly menu: string
  /** `${extension}.${id}`. */
  readonly id: string
  /** The label. */
  readonly label: string
  /** The item it follows. */
  readonly after?: string
  /** The item is enabled now. */
  readonly enabled: boolean
}

/**
 * Host-captured business target bound to a mounted `omnixa.gui-extension/2` Web Panel.
 * Changes to any field rotate the mount epoch and invalidate prior nonces and ports.
 */
export interface WebPanelMountTarget {
  /** Authoritative server identifier that owns the target location and session. */
  readonly serverID: string
  /** Connection generation of `serverID`; stale attempts are rejected fail-closed on context reads and prefills. */
  readonly serverAttempt: number
  /** Canonical workspace directory bound to this panel mount. */
  readonly locationDirectory: string
  /** Optional workspace identity when the location belongs to a named workspace; omitted for implicit-local targets. */
  readonly locationWorkspaceID?: string
  /** Optional routed session identifier when the panel is mounted on a session screen. */
  readonly sessionID?: string
}

/** One content-addressed version of an installed `omnixa.gui-extension/2` Web Panel archive. */
export interface WebPanelInstalledVersion {
  /** Canonical SHA-256 content digest identifying this installed archive version. */
  readonly contentDigest: string
  /** Declared semantic version from the archive's `manifest.json`. */
  readonly version: string
  /** Validated `omnixa.gui-extension/2` Web Panel manifest stored for this digest. */
  readonly manifest: GuiExtension.WebPanelManifest
  /** Epoch milliseconds when this content digest was installed. */
  readonly installedAt: number
  /** Capabilities explicitly granted for this exact content digest; empty when unauthorized. */
  readonly grantedCapabilities: readonly GuiExtension.WebPanelCapability[]
  /** Epoch milliseconds when the grant was revoked; omitted while not revoked. */
  readonly revokedAt?: number
  /** Number of keys persisted in `panel.storage` for this `(extensionId, contentDigest)` namespace. */
  readonly storageKeys: number
  /** Total byte size of `panel.storage` entries for this `(extensionId, contentDigest)` namespace. */
  readonly storageBytes: number
}

/** Installed status and version inventory for a single `omnixa.gui-extension/2` Web Panel extension. */
export interface WebPanelInstalledSummary {
  /** Unique extension identifier from the manifest. */
  readonly id: string
  /** Human-readable extension display name from the representative version. */
  readonly name: string
  /** Version string of the active version, or the most recently installed version when inactive. */
  readonly version: string
  /** Host UI slot supported by the panel: a session side panel or an isolated management page. */
  readonly slot: "side_panel" | "management_page"
  /** Panel tab title from the representative version's `webPanel.title`. */
  readonly title: string
  /** SHA-256 content digest currently active for this extension; omitted when none is active. */
  readonly activeDigest?: string
  /** Previous active SHA-256 content digest retained for rollback; omitted when none exists. */
  readonly previousDigest?: string
  /** Whether the extension's persisted activation row is currently enabled. */
  readonly enabled: boolean
  /** Monotonic activation revision number used to discard stale async mount or failure reports. */
  readonly revision: number
  /** Why the extension is currently blocked (for example packaged builds or invalid grants); omitted when unblocked. */
  readonly blockedReason?: string
  /** All installed content-addressed versions of this extension, sorted newest first. */
  readonly versions: readonly WebPanelInstalledVersion[]
}

/** Snapshot returned by `WebPanelBridgeClient.list()`. */
export interface WebPanelListResult {
  /** True when the desktop app runs packaged (`app.isPackaged`); `/2` Web Panel management and mounting apply equally in development and packaged builds. */
  readonly packaged: boolean
  /** Installed Web Panel extensions and their per-digest versions, grants, and storage usage. */
  readonly panels: readonly WebPanelInstalledSummary[]
  /** Enabled extensions blocked during startup verification because their digest, integrity, or grant failed checks. */
  readonly startupBlocked: readonly {
    /** Extension identifier whose persisted activation failed startup verification. */
    readonly extensionId: string
    /** Content digest that failed verification, or `null` when no active digest was recorded. */
    readonly contentDigest: string | null
    /** Machine-readable reason why startup verification blocked the extension. */
    readonly reason: string
  }[]
}

/** Active mount lease issued by Desktop main for an isolated Web Panel iframe. */
export interface WebPanelMountInfo {
  /** Unique mount identifier scoped to one host window and extension. */
  readonly mountID: string
  /** Monotonic mount epoch incremented on target change or visibility hide/show; stale epochs are rejected. */
  readonly epoch: number
  /** Single-use nonce-scoped `oc://ext-panel/<nonce>/<entry>` URL served by Desktop main. */
  readonly entryUrl: string
  /** Extension identifier owning this mount. */
  readonly extensionID: string
  /** Exact SHA-256 content digest bound to this mount. */
  readonly contentDigest: string
  /** Activation revision committed when this mount was issued. */
  readonly revision: number
  /** Panel tab title resolved from the exact mounted content digest. */
  readonly title: string
  /** Capabilities currently granted to this exact mounted content digest. */
  readonly grantedCapabilities: readonly GuiExtension.WebPanelCapability[]
}

/** Availability of the management entry for one installed `management_page` extension and host-captured target. */
export interface WebPanelManagementStatus {
  /** True only when the `/2` activation, grant, Management Surface, and authoritative backend binding all match. */
  readonly available: boolean
  /** Machine-readable unavailability reason when `available` is false; omitted when available. */
  readonly reason?: string
  /** Logical `management.page` identifier when available; omitted otherwise. */
  readonly managementPage?: string
  /** Declared `management.rpc.id` when available; omitted otherwise. */
  readonly rpcID?: string
}

/**
 * Outcome of enabling a Web Panel version or reporting a deferred mount failure.
 * - `ready`: activation committed and its in-process mount hook succeeded.
 * - `pending_mount`: activation committed and awaits the renderer iframe mount lifecycle.
 * - `discarded`: a concurrent disable, revoke, or newer revision superseded the operation.
 * - `rolled_back`: mount failed and activation rolled back to `activeDigest` at a new revision.
 * - `blocked`: mount failed and no recoverable previous version remained, so activation is disabled.
 */
export type WebPanelEnableResult =
  | {
      /** Outcome status: `"ready"` (mounted), `"pending_mount"` (awaiting iframe), or `"discarded"` (superseded). */
      readonly status: "ready" | "pending_mount" | "discarded"
      /** Extension identifier acted upon. */
      readonly extensionId: string
      /** Content digest that was targeted by the operation. */
      readonly contentDigest: string
      /** Committed or latest observed activation revision. */
      readonly revision: number
    }
  | {
      /** Outcome status indicating failed digest rolled back to a previously valid digest. */
      readonly status: "rolled_back"
      /** Extension identifier acted upon. */
      readonly extensionId: string
      /** Content digest whose mount failed and triggered rollback. */
      readonly failedDigest: string
      /** Previously valid content digest restored as active. */
      readonly activeDigest: string
      /** New activation revision committed for the rollback. */
      readonly revision: number
      /** Diagnostic error message describing why `failedDigest` failed to mount. */
      readonly error: string
    }
  | {
      /** Outcome status indicating mount failed with no recoverable previous version; extension stays disabled. */
      readonly status: "blocked"
      /** Extension identifier acted upon. */
      readonly extensionId: string
      /** Content digest whose mount failed. */
      readonly failedDigest: string
      /** New activation revision committed with `enabled: false`. */
      readonly revision: number
      /** Diagnostic error message describing the mount failure (and any rollback failure). */
      readonly error: string
    }

/** Snapshot preview of a digest's `panel.storage` contents prior to explicit purge confirmation. */
export interface WebPanelPurgePreview {
  /** Extension identifier owning the storage namespace. */
  readonly extensionId: string
  /** Exact SHA-256 content digest owning the storage namespace. */
  readonly contentDigest: string
  /** Number of stored keys covered by `snapshotDigest`. */
  readonly keyCount: number
  /** Total byte size of stored values covered by `snapshotDigest`. */
  readonly totalBytes: number
  /** SHA-256 digest of the key/value snapshot; purge rejects if storage changes before confirmation completes. */
  readonly snapshotDigest: string
}

/** Host-only `MessagePort` handoff payload forwarded from Desktop preload to the renderer host. */
export interface WebPanelPortTransfer {
  /** Mount identifier matching the active `WebPanelFrame` mount. */
  readonly mountID: string
  /** Mount epoch matching the active `WebPanelFrame` mount. */
  readonly epoch: number
  /** Exact nonce-scoped entry URL verified by Desktop main before port issuance. */
  readonly entryUrl: string
  /** Frame identity token bound to the verified iframe document. */
  readonly frameToken: string
  /** Transferred `MessagePort` to forward once to the matching sandboxed iframe `contentWindow`. */
  readonly port: MessagePort
}

/** Pending `session.intent.propose` proposal emitted by Desktop main for explicit user confirmation in the host UI. */
export interface WebPanelProposalEvent {
  /** Unique proposal identifier passed back to `confirmProposal`. */
  readonly proposalID: string
  /** Mount identifier that originated the proposal. */
  readonly mountID: string
  /** Mount epoch active when the proposal was created. */
  readonly epoch: number
  /** Extension identifier that originated the proposal. */
  readonly extensionID: string
  /** Exact SHA-256 content digest that originated the proposal. */
  readonly contentDigest: string
  /** Business target captured when the proposal was submitted; must still match on confirmation. */
  readonly target: WebPanelMountTarget
  /** Proposal action kind; currently fixed to `"prefill_prompt"`. */
  readonly kind: "prefill_prompt"
  /** Literal draft text proposed for insertion into the target session composer. */
  readonly text: string
}

/** Confirmed prefill instruction emitted by Desktop main after `confirmProposal` succeeds. */
export interface WebPanelPrefillEvent {
  /** Mount identifier whose proposal was confirmed. */
  readonly mountID: string
  /** Mount epoch verified during confirmation. */
  readonly epoch: number
  /** Extension identifier that originated the confirmed prefill. */
  readonly extensionID: string
  /** Business target verified during confirmation; the renderer re-checks server attempt and location before inserting. */
  readonly target: WebPanelMountTarget
  /** Literal text to insert into the bound session's composer without sending. */
  readonly text: string
}

/**
 * Renderer bridge for isolated `omnixa.gui-extension/2` Web Panels (G01 track 2).
 * Management and mount methods apply equally in development and packaged desktop builds; legacy `/1`
 * and any Electron `main` code remain blocked by their own hosts.
 */
export interface WebPanelBridgeClient {
  /**
   * Inspects local archive bytes and computes their canonical SHA-256 digest without installing or executing code.
   * Rejects on invalid archives, unsupported schema/runtime, or reserved built-in extension ids.
   *
   * @param source - Raw `.zip` archive bytes selected by the user.
   * @returns Parsed manifest preview, content digest, and file summary.
   */
  preview(source: Uint8Array): Promise<GuiExtension.WebPanelPreview>
  /**
   * Lists installed Web Panel extensions, per-digest versions, grants, storage usage, and startup-blocked entries.
   *
   * @returns Current Web Panel inventory and packaged-mode flag.
   */
  list(): Promise<WebPanelListResult>
  /**
   * Installs a validated local Web Panel archive after native main-process confirmation.
   * Rejects if confirmation is declined or the archive is invalid.
   *
   * @param input - Workspace context and raw archive bytes to install.
   * @returns Installed extension identifier, content digest, and version.
   */
  install(input: {
    /** Workspace directory displayed in the native confirmation dialog. */
    readonly directory: string
    /** Raw `.zip` archive bytes to verify and store content-addressed. */
    readonly source: Uint8Array
  }): Promise<{
    /** Installed extension identifier. */
    readonly extensionId: string
    /** Canonical SHA-256 content digest stored for the archive. */
    readonly contentDigest: string
    /** Version string declared in the installed manifest. */
    readonly version: string
  }>
  /**
   * Grants the exact capabilities declared by an installed content digest after native main-process confirmation.
   * Rejects if the artifact changes during confirmation, is revoked mid-flight, or the user declines.
   *
   * @param input - Workspace directory, extension identifier, and exact content digest to authorize.
   * @returns Confirmed extension identifier, content digest, and granted capabilities.
   */
  authorize(input: {
    /** Workspace directory displayed in the native confirmation dialog. */
    readonly directory: string
    /** Extension identifier to authorize. */
    readonly extensionId: string
    /** Exact SHA-256 content digest being authorized. */
    readonly contentDigest: string
  }): Promise<{
    /** Authorized extension identifier. */
    readonly extensionId: string
    /** Exact SHA-256 content digest that received the grant. */
    readonly contentDigest: string
    /** Normalized capability list persisted for this digest. */
    readonly grantedCapabilities: readonly GuiExtension.WebPanelCapability[]
  }>
  /**
   * Enables a content-addressed Web Panel version after native confirmation, optionally authorizing it in the same step.
   * Rejects when unauthorized (if `authorize` is false) or declined.
   *
   * @param input - Enable target, digest, workspace directory, and optional combined authorization flag.
   * @returns Activation status (`pending_mount`, `ready`, `discarded`, `rolled_back`, or `blocked`).
   */
  enable(input: {
    /** Workspace directory displayed in the native confirmation dialog. */
    readonly directory: string
    /** Extension identifier to enable. */
    readonly extensionId: string
    /** Exact SHA-256 content digest to activate. */
    readonly contentDigest: string
    /** When true, performs combined capability authorization and activation; defaults to false. */
    readonly authorize?: boolean
  }): Promise<WebPanelEnableResult>
  /**
   * Disables the active version of a Web Panel extension while retaining artifacts, grants, and `panel.storage`.
   *
   * @param extensionId - Extension identifier to disable.
   */
  disable(extensionId: string): Promise<void>
  /**
   * Revokes capability grants for an exact content digest and tears down its active mounts without deleting `panel.storage`.
   *
   * @param extensionId - Extension identifier owning the digest.
   * @param contentDigest - Exact SHA-256 content digest to revoke.
   */
  revoke(extensionId: string, contentDigest: string): Promise<void>
  /**
   * Removes installed artifact files and grants for one digest or the entire extension while strictly retaining `panel.storage`.
   *
   * @param extensionId - Extension identifier to remove.
   * @param contentDigest - Optional SHA-256 content digest; omit to remove all installed versions of the extension.
   */
  remove(extensionId: string, contentDigest?: string): Promise<void>
  /**
   * Copies `panel.storage` entries from one installed digest to another after native confirmation, retaining source data.
   * Rejects on quota overflow, missing digests, or declined confirmation.
   *
   * @param input - Workspace directory, extension identifier, source digest, and destination digest.
   * @returns Counts of copied keys and bytes.
   */
  migrateStorage(input: {
    /** Workspace directory displayed in the native confirmation dialog. */
    readonly directory: string
    /** Extension identifier owning both digests. */
    readonly extensionId: string
    /** Source SHA-256 content digest to copy keys from. */
    readonly fromDigest: string
    /** Destination SHA-256 content digest to copy keys into. */
    readonly toDigest: string
  }): Promise<{
    /** Number of storage keys copied to `toDigest`. */
    readonly copiedKeys: number
    /** Total bytes copied to `toDigest`. */
    readonly copiedBytes: number
  }>
  /**
   * Computes a deterministic snapshot preview of a digest's `panel.storage` entries before explicit purge.
   *
   * @param extensionId - Extension identifier owning the storage namespace.
   * @param contentDigest - Exact SHA-256 content digest to inspect.
   * @returns Storage key count, byte size, and snapshot SHA-256 digest.
   */
  previewPurge(extensionId: string, contentDigest: string): Promise<WebPanelPurgePreview>
  /**
   * Permanently deletes `panel.storage` entries for a specific digest after native confirmation against a snapshot digest.
   * Fails closed if storage mutates while confirmation is pending.
   *
   * @param input - Workspace directory, extension identifier, and exact content digest to purge.
   * @returns Snapshot summary of the purged entries.
   */
  purgeStorage(input: {
    /** Workspace directory displayed in the native confirmation dialog. */
    readonly directory: string
    /** Extension identifier owning the storage namespace. */
    readonly extensionId: string
    /** Exact SHA-256 content digest whose storage will be purged. */
    readonly contentDigest: string
  }): Promise<WebPanelPurgePreview>
  /**
   * Issues or reuses a window-scoped mount lease and nonce-scoped `oc://ext-panel/` entry URL for an enabled panel.
   * Rejects when the extension is not enabled or lacks a live grant.
   *
   * @param extensionId - Enabled extension identifier to mount in the current window.
   * @param target - Current business target (`serverID`, `serverAttempt`, directory, optional workspace and session).
   * @returns Issued mount lease with `mountID`, `epoch`, and `entryUrl`.
   */
  mount(extensionId: string, target: WebPanelMountTarget): Promise<WebPanelMountInfo>
  /**
   * Evaluates whether the management entry is available for an installed `management_page` extension and a
   * host-captured target, without mounting the page.
   *
   * @param extensionId - Installed `/2` extension identifier.
   * @param target - Host-captured server attempt and location; never taken from the iframe.
   * @returns Availability and an optional machine-readable reason; never throws for an unavailable binding.
   */
  managementStatus(extensionId: string, target: WebPanelMountTarget): Promise<WebPanelManagementStatus>
  /**
   * Opens (or reuses) the isolated management mount for an available `management_page` extension.
   * Fails closed when the `/2` activation, grant, or authoritative backend binding is not ready.
   *
   * @param extensionId - Installed `/2` extension identifier.
   * @param target - Host-captured server attempt and location; session targets are rejected.
   * @returns Active mount lease for the management iframe.
   */
  managementMount(extensionId: string, target: WebPanelMountTarget): Promise<WebPanelMountInfo>
  /**
   * Updates the business target bound to an existing mount, revoking its previous nonce and rotating `epoch`.
   * Returns `null` when the mount no longer exists or was revoked.
   *
   * @param mountID - Existing mount identifier owned by the current window.
   * @param target - Replacement business target.
   * @returns Updated mount lease with a new `epoch` and `entryUrl`, or `null` if unavailable.
   */
  updateTarget(mountID: string, target: WebPanelMountTarget): Promise<WebPanelMountInfo | null>
  /**
   * Toggles visibility for a mount; hiding immediately invalidates its port and nonce, and showing issues a fresh epoch.
   * Returns `null` when hidden or when the mount is no longer usable.
   *
   * @param mountID - Existing mount identifier owned by the current window.
   * @param hidden - True to suspend the mount; false to resume with a fresh epoch and entry URL.
   * @returns Refreshed mount lease when visible, or `null` when hidden or revoked.
   */
  setHidden(mountID: string, hidden: boolean): Promise<WebPanelMountInfo | null>
  /**
   * Reports an asynchronous iframe load or handoff failure so Desktop main can discard stale revisions, roll back, or block.
   *
   * @param input - Failed extension identifier, digest, activation revision, and failure reason.
   * @returns Settlement result (`discarded`, `rolled_back`, or `blocked`).
   */
  reportMountFailure(input: {
    /** Extension identifier whose mount failed. */
    readonly extensionId: string
    /** Exact SHA-256 content digest that failed to mount. */
    readonly contentDigest: string
    /** Activation revision associated with the failed mount; stale revisions are discarded without tearing down newer mounts. */
    readonly revision: number
    /** Human- or machine-readable failure reason recorded in rollback/blocked status. */
    readonly reason: string
  }): Promise<WebPanelEnableResult>
  /**
   * Closes the active bridge and revokes the nonce and mount lease for `mountID`.
   *
   * @param mountID - Mount identifier owned by the current window.
   */
  unmount(mountID: string): Promise<void>
  /**
   * Requests the single-use `MessageChannel` port handoff for a verified `(mountID, epoch)` iframe document.
   *
   * @param mountID - Active mount identifier owned by the current window.
   * @param epoch - Expected mount epoch; mismatches return `{ granted: false }`.
   * @returns Whether Desktop main verified the subframe and dispatched the port transfer.
   */
  handoffPort(
    mountID: string,
    epoch: number,
  ): Promise<{
    /** True when the verified iframe received a single-use port handoff; false when rejected or already handed off. */
    readonly granted: boolean
  }>
  /**
   * Confirms a pending `session.intent.propose` proposal after explicit user approval in the host UI.
   * Fails closed if the mount, epoch, target, or grant changed since the proposal was created.
   *
   * @param mountID - Mount identifier owning the proposal.
   * @param epoch - Mount epoch captured with the proposal.
   * @param proposalID - Unique proposal identifier from `WebPanelProposalEvent`.
   * @returns Whether the prefill was applied and an optional rejection reason when not applied.
   */
  confirmProposal(
    mountID: string,
    epoch: number,
    proposalID: string,
  ): Promise<{
    /** True when the proposal passed all freshness checks and emitted a prefill event. */
    readonly applied: boolean
    /** Failure reason when `applied` is false (for example `"stale_mount_or_target"` or `"proposal_not_found"`). */
    readonly reason?: string
  }>
  /**
   * Broadcasts updated host theme or locale values to active Web Panel bridges in Desktop main.
   *
   * @param input - Optional theme identifier and/or BCP-47 locale tag.
   */
  notifyHost(input: {
    /** Updated host theme name (for example `"dark"` or `"light"`). */
    readonly theme?: string
    /** Updated host locale tag. */
    readonly locale?: string
  }): void
  /**
   * Subscribes to inventory, activation, grant, or navigation-block changes affecting Web Panels.
   *
   * @param listener - Called whenever the renderer should refresh `list()`.
   * @returns Unsubscribe function.
   */
  onChanged(listener: () => void): () => void
  /**
   * Subscribes to mount invalidations triggered by target change, hide, expiry, revocation, or navigation violation.
   *
   * @param listener - Receives the invalidated mount identity and reason.
   * @returns Unsubscribe function.
   */
  onMountInvalidated(
    listener: (event: {
      /** Invalidated mount identifier. */
      readonly mountID: string
      /** Mount epoch at the time of invalidation. */
      readonly epoch: number
      /** Machine-readable invalidation reason (for example `"target_changed"`, `"hidden"`, `"digest_revoked"`). */
      readonly reason: string
    }) => void,
  ): () => void
  /**
   * Subscribes to clamped height updates requested by a mounted Web Panel via `host.resize`.
   *
   * @param listener - Receives the mount identifier and requested pixel height.
   * @returns Unsubscribe function.
   */
  onResized(
    listener: (event: {
      /** Mount identifier requesting resize. */
      readonly mountID: string
      /** Requested panel height in CSS pixels. */
      readonly height: number
    }) => void,
  ): () => void
  /**
   * Subscribes to pending `session.intent.propose` events awaiting explicit user confirmation in the host UI.
   *
   * @param listener - Receives the pending proposal payload.
   * @returns Unsubscribe function.
   */
  onProposalPending(listener: (event: WebPanelProposalEvent) => void): () => void
  /**
   * Subscribes to confirmed prefill actions emitted after `confirmProposal` succeeds.
   *
   * @param listener - Receives the target-bound prefill text to insert into the session composer.
   * @returns Unsubscribe function.
   */
  onApplyPrefill(listener: (event: WebPanelPrefillEvent) => void): () => void
  /**
   * Subscribes to host-only `MessagePort` transfers forwarded from Desktop preload after `handoffPort`.
   *
   * @param listener - Receives the verified mount metadata and transferred `MessagePort`.
   * @returns Unsubscribe function.
   */
  onPort(listener: (transfer: WebPanelPortTransfer) => void): () => void
}

/** What the desktop preload exposes to the renderer host; undefined on the web. */
export interface Bridge {
  /** Isolated Web Panel (omnixa.gui-extension/2) bridge; omitted when unsupported. */
  readonly webPanels?: WebPanelBridgeClient
  /** The app runs packaged, as main's `Build.packaged` says; the window's `Build` reports the same. */
  readonly packaged: boolean
  /**
   * Calls an Ipc method.
   *
   * @param input - The Ipc, the method and the encoded input.
   * @param signal - Aborts the call.
   * @returns The encoded output.
   */
  // SAFETY: the reply is the method's output as its schema encoded it; the renderer host decodes it with that schema.
  /* oxlint-disable anti-slop/no-unknown-returns -- see SAFETY above */
  call(
    input: {
      /** The Ipc's id. */
      readonly ipc: string
      /** The method's name. */
      readonly method: string
      /** The encoded input. */
      readonly input: unknown
    },
    signal?: AbortSignal,
  ): Promise<unknown>
  /* oxlint-enable anti-slop/no-unknown-returns */
  /**
   * Starts state sync for this window. Resolves with the current availability and state.
   *
   * @param ipc - The Ipc's id.
   */
  subscribe(ipc: string): Promise<{
    /** The Ipc is provided. */
    readonly available: boolean
    /** Its encoded state for this window. */
    readonly state?: unknown
  }>
  /**
   * Listens to every message main pushes.
   *
   * @param listener - Receives each message.
   * @returns Removes the listener.
   */
  on(listener: (message: BridgeMessage) => void): () => void
  /**
   * Lays out an embed, or hides it without a layout.
   *
   * @param id - The embed's id.
   * @param layout - Where it goes.
   */
  embed(id: string, layout?: BridgeLayout): void
  /**
   * A JPEG still of an embed.
   *
   * @param id - The embed's id.
   */
  capture(id: string): Promise<Uint8Array | undefined>
  /**
   * Runs a native menubar item from the in-app (Windows) menu.
   *
   * @param id - `${extension}.${id}`.
   */
  runMenubarItem(id: string): void
  /**
   * Tells main the current server endpoints so `ServerEndpoints.get(id)` can resolve them.
   *
   * @param servers - The window's servers.
   */
  configure(
    servers: readonly {
      /** The server's id. */
      readonly id: string
      /** Its base URL. */
      readonly url: string
      /** The window's active connection attempt generation for this server; omitted while no controller is active. */
      readonly attempt?: number
      /** The HTTP basic user name. */
      readonly username?: string
      /** The HTTP basic password. */
      readonly password?: string
    }[],
  ): void
  /** The extension manager. */
  readonly manager: {
    /**
     * Explicit enable-state rows from the existing preload startup reply, including earlier ids. Undefined (or an
     * omitted promise) means unknown: activation waits for `list()` or a live list, never assumes all are enabled.
     * An empty list is authoritative: no saved settings. A rejected promise also falls back to the manager list.
     */
    readonly initial?: Promise<readonly EnableState[] | undefined>
    /** The installed extensions, built-ins included. */
    list(): Promise<readonly Installed[]>
    /**
     * Inspects a local archive without registration or entrypoint evaluation. Omitted on hosts without a local-file
     * preview owner. A result identifies bytes, not management authorization; malformed archives reject.
     *
     * @param source - Archive bytes selected by the user; the native owner snapshots them before inspection.
     */
    readonly preview?: (source: Uint8Array) => Promise<GuiExtension.Preview>
    /** Inspects a local directory by building an immutable snapshot without running author scripts. */
    readonly previewDirectory?: (directory?: string) => Promise<{
      /** Read-only preview result for the snapshotted directory. */
      readonly preview: GuiExtension.Preview
      /** Immutable archive bytes produced from the static directory snapshot. */
      readonly source: Uint8Array
    } | null>
    /** Resolves a Git repository ref to a pinned commit OID and inspects an immutable snapshot without running scripts. */
    readonly previewGit?: (
      input: {
        /** Remote or loopback Git repository URL to fetch from. */
        readonly repository: string
        /** Branch, tag, or full commit object ID to pin and inspect. */
        readonly ref: string
      },
      signal?: AbortSignal,
    ) => Promise<{
      /** Read-only preview result for the pinned Git commit snapshot. */
      readonly preview: GuiExtension.Preview
      /** Immutable archive bytes produced from the pinned Git commit snapshot. */
      readonly source: Uint8Array
    }>
    /** Available confirmed targets and a credential-free signal for native lifecycle confirmation. */
    readonly connection?: () => Promise<LocalPackage.Connection | null>
    /**
     * Requests native target registration, withdrawal, or an exact package digest approval revocation.
     * Registration chooses its directory in main. Success never retries a package action or restores approvals.
     *
     * @param input - Target action with only the exact directory and package digest when required.
     */
    readonly target?: (input: LocalPackage.TargetAction) => Promise<void>
    /**
     * Only the window host receives a confirmed renderer. Omitting the entry withdraws that target (or a single package on that target when `packageID` is given).
     *
     * @param listener - Handles a confirmed renderer entry or a target/package withdrawal.
     */
    readonly onPackage?: (
      listener: (target: LocalPackage.Target, entry?: LocalPackage.Window, packageID?: string) => Promise<boolean>,
    ) => () => void
    /**
     * A package, target, or entire private connection was withdrawn.
     *
     * @param listener - Receives the revoked instance, optional directory, optional package ID, and optional outgoing digest.
     */
    readonly onPackageRevoked?: (
      listener: (instance: string, directory?: string, packageID?: string, digest?: string) => void,
    ) => () => void
    /** Request a native operation and report both Server and actual window activation. */
    readonly managePackage?: (
      input: LocalPackage.Target & {
        /** Managed package action to execute for the selected target. */
        operation: LocalPackage.Action
      },
    ) => Promise<LocalPackage.Status>
    /** Exports a redistributable archive for an installed package without credentials, grants, or user data. */
    readonly exportPackage?: (
      input: LocalPackage.Target & {
        /** Content SHA-256 digest of the installed package version to export. */
        digest: string
      },
    ) => Promise<boolean>
    /**
     * Enables an extension.
     *
     * @param id - The extension's id.
     */
    enable(id: string): Promise<void>
    /**
     * Disables an extension.
     *
     * @param id - The extension's id.
     */
    disable(id: string): Promise<void>
    /**
     * Reloads an extension's main entry; a failed reload keeps the last good revision.
     *
     * @param id - The extension's id.
     */
    reload(id: string): Promise<void>
    /**
     * Installs an archive.
     *
     * @param source - The archive's bytes, or a URL to download it from.
     */
    install(source: Uint8Array | string): Promise<void>
    /**
     * Removes an installed extension and its stored state. Built-ins refuse.
     *
     * @param id - The extension's id.
     */
    remove(id: string): Promise<void>
    /**
     * CommonJS renderer bundle of an installed extension.
     *
     * @param id - The extension's id.
     */
    source(id: string): Promise<string>
    /**
     * The URL of an installed extension's asset.
     *
     * @param id - The extension's id.
     * @param path - The asset's path in the archive.
     */
    asset(id: string, path: string): string
  }
}
