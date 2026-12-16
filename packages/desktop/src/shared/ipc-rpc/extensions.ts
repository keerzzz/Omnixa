import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { Transferable } from "effect/workers"
import { Location } from "@omnixa/schema/location"
import { LocalPackage } from "@omnixa/schema/local-package"
import { GuiExtension } from "@omnixa/schema/gui-extension"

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
)
