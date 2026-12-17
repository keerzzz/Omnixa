import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { ExtensionInstalled, ExtensionMenubarItem, ExtensionPayload, WebPanelMountTargetSchema } from "./extensions"

export class DeepLinksOpened extends Schema.TaggedClass<DeepLinksOpened>()("DeepLinksOpened", {
  urls: Schema.Array(Schema.String),
}) {}

export class MenuCommandTriggered extends Schema.TaggedClass<MenuCommandTriggered>()("MenuCommandTriggered", {
  id: Schema.String,
}) {}

export class WindowFullscreenChanged extends Schema.TaggedClass<WindowFullscreenChanged>()("WindowFullscreenChanged", {
  fullscreen: Schema.Boolean,
}) {}

export class WindowPinchZoomChanged extends Schema.TaggedClass<WindowPinchZoomChanged>()("WindowPinchZoomChanged", {
  enabled: Schema.Boolean,
}) {}

export class WindowZoomChanged extends Schema.TaggedClass<WindowZoomChanged>()("WindowZoomChanged", {
  factor: Schema.Number,
}) {}

// Another window wrote to a storage namespace; recipients refresh their in-memory copy.
export class StorageChanged extends Schema.TaggedClass<StorageChanged>()("StorageChanged", {
  name: Schema.String,
  insert: Schema.Record(Schema.String, Schema.String),
  remove: Schema.Array(Schema.String),
  revision: Schema.Number,
}) {}

// A main extension's Ipc state for this window, already encoded with the Ipc's schema.
export class ExtensionState extends Schema.TaggedClass<ExtensionState>()("ExtensionState", {
  ipc: Schema.String,
  state: ExtensionPayload,
}) {}

export class ExtensionEvent extends Schema.TaggedClass<ExtensionEvent>()("ExtensionEvent", {
  ipc: Schema.String,
  name: Schema.String,
  data: ExtensionPayload,
}) {}

export class ExtensionAvailable extends Schema.TaggedClass<ExtensionAvailable>()("ExtensionAvailable", {
  ipc: Schema.String,
  available: Schema.Boolean,
}) {}

export class PackageComposerRevoked extends Schema.TaggedClass<PackageComposerRevoked>()("PackageComposerRevoked", {
  instance: Schema.String,
  directory: Schema.optionalKey(Schema.String),
  packageID: Schema.optionalKey(Schema.String),
  digest: Schema.optionalKey(Schema.String),
}) {}

export class ExtensionsChanged extends Schema.TaggedClass<ExtensionsChanged>()("ExtensionsChanged", {
  list: Schema.Array(ExtensionInstalled),
}) {}

export class ExtensionMenubarItemsChanged extends Schema.TaggedClass<ExtensionMenubarItemsChanged>()(
  "ExtensionMenubarItemsChanged",
  { items: Schema.Array(ExtensionMenubarItem) },
) {}

export class WebPanelsChanged extends Schema.TaggedClass<WebPanelsChanged>()("WebPanelsChanged", {}) {}

export class WebPanelMountInvalidated extends Schema.TaggedClass<WebPanelMountInvalidated>()(
  "WebPanelMountInvalidated",
  { mountID: Schema.String, epoch: Schema.Number, reason: Schema.String },
) {}

export class WebPanelResized extends Schema.TaggedClass<WebPanelResized>()("WebPanelResized", {
  mountID: Schema.String,
  height: Schema.Number,
}) {}

export class WebPanelProposalPending extends Schema.TaggedClass<WebPanelProposalPending>()("WebPanelProposalPending", {
  proposalID: Schema.String,
  mountID: Schema.String,
  epoch: Schema.Number,
  extensionID: Schema.String,
  contentDigest: Schema.String,
  target: WebPanelMountTargetSchema,
  kind: Schema.Literal("prefill_prompt"),
  text: Schema.String,
}) {}

export class WebPanelApplyPrefill extends Schema.TaggedClass<WebPanelApplyPrefill>()("WebPanelApplyPrefill", {
  mountID: Schema.String,
  epoch: Schema.Number,
  extensionID: Schema.String,
  target: WebPanelMountTargetSchema,
  text: Schema.String,
}) {}

export const DesktopEvent = Schema.Union([
  DeepLinksOpened,
  MenuCommandTriggered,
  WindowFullscreenChanged,
  WindowPinchZoomChanged,
  WindowZoomChanged,
  StorageChanged,
  ExtensionState,
  ExtensionEvent,
  ExtensionAvailable,
  ExtensionsChanged,
  PackageComposerRevoked,
  ExtensionMenubarItemsChanged,
  WebPanelsChanged,
  WebPanelMountInvalidated,
  WebPanelResized,
  WebPanelProposalPending,
  WebPanelApplyPrefill,
])

export type DesktopEvent = Schema.Schema.Type<typeof DesktopEvent>

export const DesktopEvents = Rpc.make("DesktopEvents", { success: DesktopEvent, stream: true })

export const EventRpcs = RpcGroup.make(DesktopEvents)
