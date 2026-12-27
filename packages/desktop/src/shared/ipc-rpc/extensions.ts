import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { Transferable } from "effect/workers"
import { Location } from "@omnixa/schema/location"
import { LocalPackage } from "@omnixa/schema/local-package"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import { StorageItem, StorageOutcome, StorageSubject } from "@omnixa/plugin/package-lifecycle"

const text = (maximum: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maximum))

const id = text(256)

// Ipc payloads are already encoded by the extension's own schemas and cross by structured
// clone, so the JSON codec passes them through untouched, bytes included. Encoded values must be
// JSON values or Uint8Arrays: the renderer drops undefined keys the way JSON would.
export const ExtensionPayload = Schema.declare((_: unknown): _ is unknown => true, { toCodecJson: () => undefined })

export const ExtensionErrorCode = Schema.Literals([
  // Calls into a main extension's Ipc.
  "unavailable",
  "method",
  "input",
  "output",
  "failed",
  // The extension manager.
  "notFound",
  "builtin",
  "reserved",
  "invalidArchive",
  "invalidManifest",
  "missingEntry",
  "invalidPath",
  "invalidModule",
  "tooLarge",
  "download",
  "url",
  "invalidSource",
  "invalidUrl",
  "unsupportedSource",
  "gitFailed",
  "gitRefNotFound",
  "aborted",
  "contentChanged",
])

export type ExtensionErrorCode = typeof ExtensionErrorCode.Type

export const ExtensionFailure = Schema.Struct({ code: ExtensionErrorCode, message: Schema.optionalKey(Schema.String) })

export type ExtensionFailure = typeof ExtensionFailure.Type

// Window DIPs from the renderer, zoom applied. Background is RGBA with every channel 0-255; corners
// in that color mask the view's bottom edge to `radius`, redrawing the card's `border` ring along the arc.
const channel = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 255 }))

const rgba = Schema.Tuple([channel, channel, channel, channel])

const ExtensionLayout = Schema.Struct({
  visible: Schema.Boolean,
  bounds: Schema.optionalKey(
    Schema.Struct({ x: Schema.Finite, y: Schema.Finite, width: Schema.Finite, height: Schema.Finite }),
  ),
  viewport: Schema.optionalKey(Schema.Struct({ width: Schema.Finite, height: Schema.Finite })),
  background: Schema.optionalKey(rgba),
  radius: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  border: Schema.optionalKey(
    Schema.Struct({ color: rgba, width: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 10 })) }),
  ),
})

export const ExtensionEndpoint = Schema.Struct({
  id: text(16_384),
  url: text(16_384),
  attempt: Schema.optionalKey(Schema.Finite),
  username: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1_024))),
  password: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_096))),
})

export type ExtensionEndpoint = typeof ExtensionEndpoint.Type

export const ExtensionInstalled = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: Schema.String,
  builtin: Schema.Boolean,
  enabled: Schema.Boolean,
  revision: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
})

export type ExtensionInstalled = typeof ExtensionInstalled.Type

export const ExtensionMenubarItem = Schema.Struct({
  menu: Schema.String,
  id: Schema.String,
  label: Schema.String,
  after: Schema.optionalKey(Schema.String),
  enabled: Schema.Boolean,
})

export type ExtensionMenubarItem = typeof ExtensionMenubarItem.Type

// The renderer sends a structured clone, not the base64 string the JSON codec expects for plain Uint8Array.
const packageAction = Schema.Union([
  LocalPackage.Action.members[0],
  Schema.Struct({ ...LocalPackage.Action.members[1].fields, source: Schema.optional(Transferable.Uint8Array) }),
])

const digest = text(128)

const directoryPath = text(16_384)

export const WebPanelMountTargetSchema = Schema.Struct({
  serverID: text(512),
  serverAttempt: Schema.Finite,
  locationDirectory: directoryPath,
  locationWorkspaceID: Schema.optionalKey(text(1_024)),
  sessionID: Schema.optionalKey(text(512)),
})

export type WebPanelMountTargetInput = typeof WebPanelMountTargetSchema.Type

export const WebPanelInstalledVersionSchema = Schema.Struct({
  contentDigest: digest,
  version: Schema.String,
  manifest: GuiExtension.WebPanelManifest,
  installedAt: Schema.Finite,
  grantedCapabilities: Schema.Array(GuiExtension.WebPanelCapability),
  revokedAt: Schema.optionalKey(Schema.Finite),
  storageKeys: Schema.Finite,
  storageBytes: Schema.Finite,
})

export type WebPanelInstalledVersion = typeof WebPanelInstalledVersionSchema.Type

export const WebPanelInstalledSummarySchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: Schema.String,
  slot: Schema.Literals(["side_panel", "management_page"]),
  title: Schema.String,
  activeDigest: Schema.optionalKey(Schema.String),
  previousDigest: Schema.optionalKey(Schema.String),
  enabled: Schema.Boolean,
  revision: Schema.Finite,
  blockedReason: Schema.optionalKey(Schema.String),
  versions: Schema.Array(WebPanelInstalledVersionSchema),
})

export type WebPanelInstalledSummary = typeof WebPanelInstalledSummarySchema.Type

export const WebPanelStartupBlockedSchema = Schema.Struct({
  extensionId: Schema.String,
  contentDigest: Schema.NullOr(Schema.String),
  reason: Schema.String,
})

export const WebPanelListResultSchema = Schema.Struct({
  packaged: Schema.Boolean,
  panels: Schema.Array(WebPanelInstalledSummarySchema),
  startupBlocked: Schema.Array(WebPanelStartupBlockedSchema),
})

export type WebPanelListResult = typeof WebPanelListResultSchema.Type

export const WebPanelMountInfoSchema = Schema.Struct({
  mountID: Schema.String,
  epoch: Schema.Finite,
  entryUrl: Schema.String,
  extensionID: Schema.String,
  contentDigest: Schema.String,
  revision: Schema.Finite,
  title: Schema.String,
  grantedCapabilities: Schema.Array(GuiExtension.WebPanelCapability),
})

export type WebPanelMountInfo = typeof WebPanelMountInfoSchema.Type

/** Availability of the management entry for one extension and one host-captured target. */
export const WebPanelManagementStatusSchema = Schema.Struct({
  available: Schema.Boolean,
  reason: Schema.optionalKey(Schema.String),
  managementPage: Schema.optionalKey(Schema.String),
  rpcID: Schema.optionalKey(Schema.String),
})

export type WebPanelManagementStatus = typeof WebPanelManagementStatusSchema.Type

export const WebPanelEnableResultSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literals(["ready", "pending_mount", "discarded"]),
    extensionId: Schema.String,
    contentDigest: Schema.String,
    revision: Schema.Finite,
  }),
  Schema.Struct({
    status: Schema.Literal("rolled_back"),
    extensionId: Schema.String,
    failedDigest: Schema.String,
    activeDigest: Schema.String,
    revision: Schema.Finite,
    error: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal("blocked"),
    extensionId: Schema.String,
    failedDigest: Schema.String,
    revision: Schema.Finite,
    error: Schema.String,
  }),
])

export const WebPanelPurgePreviewSchema = Schema.Struct({
  extensionId: Schema.String,
  contentDigest: Schema.String,
  keyCount: Schema.Finite,
  totalBytes: Schema.Finite,
  snapshotDigest: Schema.String,
})

export const ExtensionRpcs = RpcGroup.make(
  Rpc.make("ExtensionCall", {
    payload: { ipc: id, method: id, input: Schema.optionalKey(ExtensionPayload) },
    success: ExtensionPayload,
    error: ExtensionFailure,
  }),
  Rpc.make("ExtensionSubscribe", {
    payload: { ipc: id },
    success: Schema.Struct({ available: Schema.Boolean, state: Schema.optionalKey(ExtensionPayload) }),
  }),
  Rpc.make("ExtensionEmbed", { payload: { id, layout: Schema.optionalKey(ExtensionLayout) } }),
  Rpc.make("ExtensionCapture", { payload: { id }, success: Schema.NullOr(Transferable.Uint8Array) }),
  Rpc.make("ExtensionMenubarItem", { payload: { id } }),
  Rpc.make("ExtensionMenubarItems", { success: Schema.Array(ExtensionMenubarItem) }),
  Rpc.make("ExtensionConfigure", { payload: { servers: Schema.Array(ExtensionEndpoint) } }),
  Rpc.make("ExtensionList", { success: Schema.Array(ExtensionInstalled) }),
  Rpc.make("ExtensionPreview", {
    payload: { source: Transferable.Uint8Array },
    success: GuiExtension.Preview,
    error: ExtensionFailure,
  }),
  Rpc.make("ExtensionPreviewDirectory", {
    payload: { directory: Schema.optionalKey(text(16_384)) },
    success: Schema.NullOr(Schema.Struct({ preview: GuiExtension.Preview, source: Transferable.Uint8Array })),
    error: ExtensionFailure,
  }),
  Rpc.make("ExtensionPreviewGit", {
    payload: { repository: text(4_096), ref: text(1_024) },
    success: Schema.Struct({ preview: GuiExtension.Preview, source: Transferable.Uint8Array }),
    error: ExtensionFailure,
  }),
  Rpc.make("ExtensionPackageConnection", { success: Schema.NullOr(LocalPackage.Connection), error: ExtensionFailure }),
  Rpc.make("ExtensionPackageTarget", { payload: LocalPackage.TargetAction, error: ExtensionFailure }),
  Rpc.make("ExtensionPackageStorageList", {
    payload: LocalPackage.Target,
    success: Schema.Array(StorageItem),
    error: ExtensionFailure,
  }),
  Rpc.make("ExtensionPackageStorageChange", {
    payload: { ...LocalPackage.Target.fields, subject: StorageSubject },
    success: Schema.Union([StorageOutcome, Schema.Literal("canceled")]),
    error: ExtensionFailure,
  }),
  Rpc.make("ExtensionPackageManage", {
    payload: { ...LocalPackage.Target.fields, operation: packageAction },
    success: LocalPackage.Receipt,
    error: ExtensionFailure,
  }),
  Rpc.make("ExtensionPackageWindowConfirm", {
    payload: {
      ...LocalPackage.Target.fields,
      location: Location.PublicInfo,
      id: LocalPackage.Release.fields.id,
      version: LocalPackage.Release.fields.version,
      digest: LocalPackage.Release.fields.digest,
      operation: LocalPackage.Command.fields.operation,
      attempt: Schema.optionalKey(LocalPackage.Command.fields.operation),
      serverID: Schema.optionalKey(LocalPackage.ServerPackageState.fields.serverID),
      activationGeneration: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128))),
      ok: Schema.Boolean,
      error: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
    },
    success: Schema.Struct({ ok: Schema.Boolean, pending: Schema.Array(LocalPackage.Command) }),
    error: ExtensionFailure,
  }),
  Rpc.make("ExtensionPackageExport", {
    payload: { ...LocalPackage.Target.fields, digest: LocalPackage.Release.fields.digest },
    success: Schema.Boolean,
    error: ExtensionFailure,
  }),
  Rpc.make("ExtensionEnable", { payload: { id }, error: ExtensionFailure }),
  Rpc.make("ExtensionDisable", { payload: { id }, error: ExtensionFailure }),
  Rpc.make("ExtensionReload", { payload: { id }, error: ExtensionFailure }),
  Rpc.make("ExtensionInstall", {
    payload: { source: Schema.Union([Transferable.Uint8Array, text(16_384)]) },
    error: ExtensionFailure,
  }),
  Rpc.make("ExtensionRemove", { payload: { id }, error: ExtensionFailure }),
  Rpc.make("ExtensionSource", { payload: { id }, success: Schema.String, error: ExtensionFailure }),
  // Isolated Web Panel (omnixa.gui-extension/2) RPCs: strictly separated from /1 legacy manager & main execution.
  Rpc.make("WebPanelPreview", {
    payload: { source: Transferable.Uint8Array },
    success: GuiExtension.WebPanelPreview,
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelList", { success: WebPanelListResultSchema }),
  Rpc.make("WebPanelInstall", {
    payload: { directory: directoryPath, source: Transferable.Uint8Array },
    success: Schema.Struct({ extensionId: Schema.String, contentDigest: Schema.String, version: Schema.String }),
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelAuthorize", {
    payload: { directory: directoryPath, extensionId: id, contentDigest: digest },
    success: Schema.Struct({
      extensionId: Schema.String,
      contentDigest: Schema.String,
      grantedCapabilities: Schema.Array(GuiExtension.WebPanelCapability),
    }),
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelEnable", {
    payload: {
      directory: directoryPath,
      extensionId: id,
      contentDigest: digest,
      authorize: Schema.optionalKey(Schema.Boolean),
    },
    success: WebPanelEnableResultSchema,
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelDisable", { payload: { extensionId: id }, error: ExtensionFailure }),
  Rpc.make("WebPanelRevoke", { payload: { extensionId: id, contentDigest: digest }, error: ExtensionFailure }),
  Rpc.make("WebPanelRemove", {
    payload: { extensionId: id, contentDigest: Schema.optionalKey(digest) },
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelMigrateStorage", {
    payload: { directory: directoryPath, extensionId: id, fromDigest: digest, toDigest: digest },
    success: Schema.Struct({ copiedKeys: Schema.Finite, copiedBytes: Schema.Finite }),
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelPurgePreview", {
    payload: { extensionId: id, contentDigest: digest },
    success: WebPanelPurgePreviewSchema,
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelPurgeStorage", {
    payload: { directory: directoryPath, extensionId: id, contentDigest: digest },
    success: WebPanelPurgePreviewSchema,
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelMount", {
    payload: { extensionId: id, target: WebPanelMountTargetSchema },
    success: WebPanelMountInfoSchema,
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelManagementStatus", {
    payload: { extensionId: id, target: WebPanelMountTargetSchema },
    success: WebPanelManagementStatusSchema,
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelManagementMount", {
    payload: { extensionId: id, target: WebPanelMountTargetSchema },
    success: WebPanelMountInfoSchema,
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelUpdateTarget", {
    payload: { mountID: id, target: WebPanelMountTargetSchema },
    success: Schema.NullOr(WebPanelMountInfoSchema),
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelSetHidden", {
    payload: { mountID: id, hidden: Schema.Boolean },
    success: Schema.NullOr(WebPanelMountInfoSchema),
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelReportMountFailure", {
    payload: { extensionId: id, contentDigest: digest, revision: Schema.Finite, reason: text(1_024) },
    success: WebPanelEnableResultSchema,
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelUnmount", { payload: { mountID: id }, error: ExtensionFailure }),
  Rpc.make("WebPanelHandoffPort", {
    payload: { mountID: id, epoch: Schema.Finite },
    success: Schema.Struct({ granted: Schema.Boolean }),
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelConfirmProposal", {
    payload: { mountID: id, epoch: Schema.Finite, proposalID: id },
    success: Schema.Struct({ applied: Schema.Boolean, reason: Schema.optionalKey(Schema.String) }),
    error: ExtensionFailure,
  }),
  Rpc.make("WebPanelNotifyHost", {
    payload: { theme: Schema.optionalKey(text(128)), locale: Schema.optionalKey(text(64)) },
  }),
)
