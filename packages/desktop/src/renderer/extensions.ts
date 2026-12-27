import { Predicate } from "effect"
import type { Platform } from "@omnixa/app/desktop"
import { createPackageWindow } from "./package-window"
import type { Bridge, BridgeMessage, WebPanelPortTransfer } from "@omnixa/gui-extensions/sdk/bridge"
import type { ExtensionFailure } from "../shared/ipc-rpc/extensions"
import { WebPanelPortChannel, type WebPanelPortMeta } from "../shared/ipc-transport"
import { api } from "./api"
import { cancellable, invoke, listen, send } from "./ipc-client"

/** The listeners' attachment to main's extension events, while any listener is registered. */
type Attachment = { stop?: () => void }

function isWebPanelPortMeta(value: unknown): value is WebPanelPortMeta {
  return (
    Predicate.isObjectOrArray(value) &&
    "mountID" in value &&
    Predicate.isString(value.mountID) &&
    "epoch" in value &&
    Predicate.isNumber(value.epoch) &&
    "entryUrl" in value &&
    Predicate.isString(value.entryUrl) &&
    "frameToken" in value &&
    Predicate.isString(value.frameToken)
  )
}

function createWebPanelBridgeClient(): NonNullable<Bridge["webPanels"]> {
  const portListeners = new Set<(transfer: WebPanelPortTransfer) => void>()
  let stopWindowListener: (() => void) | undefined

  const ensurePortListener = () => {
    if (stopWindowListener) return

    const handler = (event: MessageEvent) => {
      if (event.source !== window) return
      const payload: unknown = event.data

      if (!Predicate.isObjectOrArray(payload) || !("channel" in payload)) return

      if (payload.channel !== WebPanelPortChannel || !("meta" in payload)) return

      if (!isWebPanelPortMeta(payload.meta)) return
      const transferred = event.ports[0]

      if (!transferred) return
      const transfer: WebPanelPortTransfer = { ...payload.meta, port: transferred }
      portListeners.forEach((listener) => listener(transfer))
    }

    window.addEventListener("message", handler)
    stopWindowListener = () => {
      window.removeEventListener("message", handler)
      stopWindowListener = undefined
    }
  }

  return {
    preview: (source) => manage(invoke("WebPanelPreview", { source: new Uint8Array(source) })),
    list: () => manage(invoke("WebPanelList")),
    install: ({ directory, source }) =>
      manage(invoke("WebPanelInstall", { directory, source: new Uint8Array(source) })),
    authorize: (input) => manage(invoke("WebPanelAuthorize", input)),
    enable: (input) => manage(invoke("WebPanelEnable", input)),
    disable: (extensionId) => manage(invoke("WebPanelDisable", { extensionId })),
    revoke: (extensionId, contentDigest) => manage(invoke("WebPanelRevoke", { extensionId, contentDigest })),
    remove: (extensionId, contentDigest) =>
      manage(invoke("WebPanelRemove", contentDigest === undefined ? { extensionId } : { extensionId, contentDigest })),
    migrateStorage: (input) => manage(invoke("WebPanelMigrateStorage", input)),
    previewPurge: (extensionId, contentDigest) =>
      manage(invoke("WebPanelPurgePreview", { extensionId, contentDigest })),
    purgeStorage: (input) => manage(invoke("WebPanelPurgeStorage", input)),
    mount: (extensionId, target) => manage(invoke("WebPanelMount", { extensionId, target })),
    managementStatus: (extensionId, target) => manage(invoke("WebPanelManagementStatus", { extensionId, target })),
    managementMount: (extensionId, target) => manage(invoke("WebPanelManagementMount", { extensionId, target })),
    updateTarget: (mountID, target) => manage(invoke("WebPanelUpdateTarget", { mountID, target })),
    setHidden: (mountID, hidden) => manage(invoke("WebPanelSetHidden", { mountID, hidden })),
    reportMountFailure: (input) => manage(invoke("WebPanelReportMountFailure", input)),
    unmount: (mountID) => manage(invoke("WebPanelUnmount", { mountID })),
    handoffPort: (mountID, epoch) => manage(invoke("WebPanelHandoffPort", { mountID, epoch })),
    confirmProposal: (mountID, epoch, proposalID) =>
      manage(invoke("WebPanelConfirmProposal", { mountID, epoch, proposalID })),
    notifyHost: (input) => send("WebPanelNotifyHost", input),
    onChanged: (listener) => listen("WebPanelsChanged", () => listener()),
    onMountInvalidated: (listener) =>
      listen("WebPanelMountInvalidated", (event) =>
        listener({ mountID: event.mountID, epoch: event.epoch, reason: event.reason }),
      ),
    onResized: (listener) =>
      listen("WebPanelResized", (event) => listener({ mountID: event.mountID, height: event.height })),
    onProposalPending: (listener) =>
      listen("WebPanelProposalPending", (event) =>
        listener({
          proposalID: event.proposalID,
          mountID: event.mountID,
          epoch: event.epoch,
          extensionID: event.extensionID,
          contentDigest: event.contentDigest,
          target: event.target,
          kind: event.kind,
          text: event.text,
        }),
      ),
    onApplyPrefill: (listener) =>
      listen("WebPanelApplyPrefill", (event) =>
        listener({
          mountID: event.mountID,
          epoch: event.epoch,
          extensionID: event.extensionID,
          target: event.target,
          text: event.text,
        }),
      ),
    onPort(listener) {
      portListeners.add(listener)
      ensurePortListener()

      return () => {
        portListeners.delete(listener)

        if (portListeners.size === 0) stopWindowListener?.()
      }
    },
  }
}

/** The renderer end of the GUI extension bridge; main hosts every Ipc, embed, and archive. */
export function createExtensionBridge(): NonNullable<Platform["extensions"]> {
  const webPanels = createWebPanelBridgeClient()
  const listeners = new Set<(message: BridgeMessage) => void>()

  const packageWindow = createPackageWindow({
    confirmWindow: (input) => manage(invoke("ExtensionPackageWindowConfirm", input)),
  })

  const dispatch = (message: BridgeMessage) => listeners.forEach((listener) => listener(message))
  const attached: Attachment = {}
  // MenubarItem contributions change through events; a window that starts listening late asks once.
  const menubar = { revision: 0 }

  const attach = () => {
    const stops = [
      listen("ExtensionState", (event) => dispatch({ type: "state", ipc: event.ipc, state: event.state })),
      listen("ExtensionEvent", (event) =>
        dispatch({ type: "event", ipc: event.ipc, name: event.name, data: event.data }),
      ),
      listen("ExtensionAvailable", (event) =>
        dispatch({ type: "available", ipc: event.ipc, available: event.available }),
      ),
      listen("ExtensionsChanged", (event) => dispatch({ type: "extensions", list: event.list })),
      listen("PackageComposerRevoked", (event) =>
        packageWindow.revoke(event.instance, event.directory, event.packageID, event.digest),
      ),
      listen("ExtensionMenubarItemsChanged", (event) => {
        menubar.revision++
        dispatch({ type: "menubarItems", items: event.items })
      }),
    ]

    const revision = menubar.revision
    void invoke("ExtensionMenubarItems").then((items) => {
      if (attached.stop && menubar.revision === revision) dispatch({ type: "menubarItems", items })
    })

    return () => stops.forEach((stop) => stop())
  }

  return {
    packaged: api.getWindowBootstrap().packaged ?? false,
    call: (input, signal) =>
      cancellable("ExtensionCall", input, signal).catch((cause: unknown) => {
        throw failure(cause)
      }),
    subscribe: (ipc) => invoke("ExtensionSubscribe", { ipc }),
    on(listener) {
      listeners.add(listener)
      attached.stop ??= attach()

      return () => {
        listeners.delete(listener)

        if (listeners.size > 0) return
        attached.stop?.()
        attached.stop = undefined
      }
    },
    embed: (id, layout) => send("ExtensionEmbed", { id, layout }),
    capture: (id) => invoke("ExtensionCapture", { id }).then((data) => data ?? undefined),
    runMenubarItem: (id) => send("ExtensionMenubarItem", { id }),
    configure: (servers) => send("ExtensionConfigure", { servers }),
    manager: {
      initial: window.electron.extensions,
      list: () => invoke("ExtensionList"),
      connection: () => manage(invoke("ExtensionPackageConnection")),
      target: (input) => manage(invoke("ExtensionPackageTarget", input)),
      storageList: (input) => manage(invoke("ExtensionPackageStorageList", input)),
      changeStorage: (input) => manage(invoke("ExtensionPackageStorageChange", input)),
      onPackage: (listener) => packageWindow.onPackage(listener),
      onPackageRevoked: (listener) =>
        listen("PackageComposerRevoked", (event) =>
          listener(event.instance, event.directory, event.packageID, event.digest),
        ),
      managePackage: (input) =>
        packageWindow.run(input, () => {
          const operation = input.operation

          return manage(
            invoke("ExtensionPackageManage", {
              ...input,
              operation:
                operation.action === "list"
                  ? operation
                  : { ...operation, source: operation.source && new Uint8Array(operation.source) },
            }),
          )
        }),
      exportPackage: (input) => manage(invoke("ExtensionPackageExport", input)),
      preview: (source) => manage(invoke("ExtensionPreview", { source: new Uint8Array(source) })),
      previewDirectory: (directory) =>
        manage(invoke("ExtensionPreviewDirectory", directory === undefined ? {} : { directory })),
      previewGit: (input, signal) => manage(cancellable("ExtensionPreviewGit", input, signal)),
      enable: (id) => manage(invoke("ExtensionEnable", { id })),
      disable: (id) => manage(invoke("ExtensionDisable", { id })),
      reload: (id) => manage(invoke("ExtensionReload", { id })),
      install: (source) =>
        manage(invoke("ExtensionInstall", { source: Predicate.isString(source) ? source : new Uint8Array(source) })),
      remove: (id) => manage(invoke("ExtensionRemove", { id })),
      source: (id) => manage(invoke("ExtensionSource", { id })),
      asset: (id, path) =>
        `oc://extensions/${encodeURIComponent(id)}/${path.split("/").map(encodeURIComponent).join("/")}`,
    },
    webPanels,
  }
}

function manage<Value>(request: Promise<Value>) {
  return request.catch((cause: unknown) => {
    throw failure(cause)
  })
}

// Main fails with a code the renderer host maps to its own copy; the code is also the message.
function failure(cause: unknown) {
  if (!isFailure(cause)) return cause

  return Object.assign(new Error(cause.message ?? cause.code), { code: cause.code })
}

function isFailure(error: unknown): error is ExtensionFailure {
  return Predicate.hasProperty(error, "code") && Predicate.isString(error.code)
}
