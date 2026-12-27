import type { GuiExtension } from "@omnixa/schema/gui-extension"
import { trustedNativeT, type TrustedNativeKey } from "../native/translations"

export type WebPanelConfirmTarget = {
  readonly windowId: number
  readonly directory: string
  readonly isValid: () => boolean
}

export type WebPanelConfirmRequest =
  | {
      readonly action: "install" | "authorize" | "enable" | "authorize_and_enable"
      readonly extensionId: string
      readonly version: string
      readonly contentDigest: string
      readonly capabilities: readonly GuiExtension.WebPanelCapability[]
      readonly target: WebPanelConfirmTarget
    }
  | {
      readonly action: "management_switch"
      readonly extensionId: string
      readonly packageID: string
      readonly fromVersion: string
      readonly fromDigest: string
      readonly toVersion: string
      readonly toDigest: string
      readonly target: WebPanelConfirmTarget
    }
  | {
      readonly action: "management_write"
      readonly extensionId: string
      readonly contentDigest: string
      readonly instance: string
      readonly project: string
      readonly packageID: string
      readonly packageDigest: string
      readonly rpcID: string
      readonly method: string
      readonly argumentsJSON?: string
      readonly target: WebPanelConfirmTarget
    }
  | {
      readonly action: "migrate_storage"
      readonly extensionId: string
      readonly fromDigest: string
      readonly toDigest: string
      readonly keyCount: number
      readonly totalBytes: number
      readonly target: WebPanelConfirmTarget
    }
  | {
      readonly action: "purge_storage"
      readonly extensionId: string
      readonly contentDigest: string
      readonly keyCount: number
      readonly totalBytes: number
      readonly target: WebPanelConfirmTarget
    }

export type WebPanelConfirmDialog = {
  readonly type: "question"
  readonly title: string
  readonly message: string
  readonly detail: string
  readonly buttons: readonly [string, string]
  readonly cancelId: 0
  readonly defaultId: 0
  readonly noLink: true
}

export type WebPanelConfirmFn = (
  request: WebPanelConfirmRequest,
  dialog: WebPanelConfirmDialog,
) => Promise<boolean> | boolean

export type NativeDialogWindow = {
  readonly isDestroyed: () => boolean
}

export type NativeMessageBoxAdapter<W extends NativeDialogWindow = NativeDialogWindow> = {
  readonly resolveWindow: (windowId: number) => W | null | undefined
  readonly showMessageBox: (parent: W, options: WebPanelConfirmDialog) => Promise<{ readonly response: number }>
}

const ACTION_KEYS: Record<WebPanelConfirmRequest["action"], TrustedNativeKey> = {
  install: "desktop.webPanel.confirm.install",
  authorize: "desktop.webPanel.confirm.authorize",
  enable: "desktop.webPanel.confirm.enable",
  authorize_and_enable: "desktop.webPanel.confirm.authorize_and_enable",
  migrate_storage: "desktop.webPanel.confirm.migrate_storage",
  purge_storage: "desktop.webPanel.confirm.purge_storage",
  management_write: "desktop.webPanel.confirm.management_write",
  management_switch: "desktop.webPanel.confirm.management_switch",
}

const SCOPE_KEYS: Record<WebPanelConfirmRequest["action"], TrustedNativeKey> = {
  install: "desktop.webPanel.confirm.scope.install",
  authorize: "desktop.webPanel.confirm.scope.authorize",
  enable: "desktop.webPanel.confirm.scope.enable",
  authorize_and_enable: "desktop.webPanel.confirm.scope.authorize_and_enable",
  migrate_storage: "desktop.webPanel.confirm.scope.migrate_storage",
  purge_storage: "desktop.webPanel.confirm.scope.purge_storage",
  management_write: "desktop.webPanel.confirm.scope.management_write",
  management_switch: "desktop.webPanel.confirm.scope.management_switch",
}

function escapeDirectionalControls(value: string) {
  return value.replace(
    /[\u0085\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  )
}

export function buildWebPanelConfirmDialog(request: WebPanelConfirmRequest): WebPanelConfirmDialog {
  const label = trustedNativeT(ACTION_KEYS[request.action])

  const rows: [string, string | number][] = [
    [trustedNativeT("desktop.webPanel.confirm.field.extension"), request.extensionId],
    [trustedNativeT("desktop.webPanel.confirm.field.directory"), request.target.directory],
    [trustedNativeT("desktop.webPanel.confirm.field.window"), request.target.windowId],
  ]

  if (request.action === "management_switch") {
    rows.push(
      [trustedNativeT("desktop.webPanel.confirm.field.backend"), request.packageID],
      [trustedNativeT("desktop.webPanel.confirm.field.currentVersion"), request.fromVersion],
      [trustedNativeT("desktop.webPanel.confirm.field.fromDigest"), request.fromDigest],
      [trustedNativeT("desktop.webPanel.confirm.field.targetVersion"), request.toVersion],
      [trustedNativeT("desktop.webPanel.confirm.field.toDigest"), request.toDigest],
    )
  } else if (request.action === "management_write") {
    rows.push(
      [trustedNativeT("desktop.webPanel.confirm.field.digest"), request.contentDigest],
      [trustedNativeT("desktop.webPanel.confirm.field.instance"), request.instance],
      [trustedNativeT("desktop.webPanel.confirm.field.project"), request.project],
      [trustedNativeT("desktop.webPanel.confirm.field.backend"), request.packageID],
      [trustedNativeT("desktop.webPanel.confirm.field.backendDigest"), request.packageDigest],
      [trustedNativeT("desktop.webPanel.confirm.field.method"), request.rpcID + " / " + request.method],
    )
  } else if (request.action === "migrate_storage") {
    rows.push(
      [trustedNativeT("desktop.webPanel.confirm.field.fromDigest"), request.fromDigest],
      [trustedNativeT("desktop.webPanel.confirm.field.toDigest"), request.toDigest],
      [trustedNativeT("desktop.webPanel.confirm.field.keys"), request.keyCount],
      [trustedNativeT("desktop.webPanel.confirm.field.bytes"), request.totalBytes],
    )
  } else if (request.action === "purge_storage") {
    rows.push(
      [trustedNativeT("desktop.webPanel.confirm.field.digest"), request.contentDigest],
      [trustedNativeT("desktop.webPanel.confirm.field.keys"), request.keyCount],
      [trustedNativeT("desktop.webPanel.confirm.field.bytes"), request.totalBytes],
    )
  } else {
    rows.push(
      [trustedNativeT("desktop.webPanel.confirm.field.version"), request.version],
      [trustedNativeT("desktop.webPanel.confirm.field.digest"), request.contentDigest],
      [
        trustedNativeT("desktop.webPanel.confirm.field.capabilities"),
        request.capabilities.length
          ? request.capabilities.join(", ")
          : trustedNativeT("desktop.webPanel.confirm.field.none"),
      ],
    )
  }

  const detail = [
    ...rows.map(([key, value]) => `${key}  ${escapeDirectionalControls(JSON.stringify(String(value)))}`),
    ...(request.action === "management_write"
      ? [
          trustedNativeT("desktop.webPanel.confirm.field.arguments") +
            "  " +
            escapeDirectionalControls(request.argumentsJSON ?? trustedNativeT("desktop.webPanel.confirm.field.none")),
        ]
      : []),
    trustedNativeT(SCOPE_KEYS[request.action]),
  ].join("\n")

  return {
    type: "question",
    title: trustedNativeT("desktop.webPanel.confirm.title"),
    message: label,
    detail,
    buttons: [trustedNativeT("desktop.webPanel.confirm.cancel"), label],
    cancelId: 0,
    defaultId: 0,
    noLink: true,
  }
}

/**
 * Main-process native confirmation boundary adapter.
 * Verifies parent window existence/liveness and target validity both before and after showing the native message box.
 */
export function createNativeWebPanelConfirm<W extends NativeDialogWindow>(
  adapter: NativeMessageBoxAdapter<W>,
): WebPanelConfirmFn {
  return async (request, dialogOptions) => {
    if (!request.target.isValid()) return false
    const parent = adapter.resolveWindow(request.target.windowId)

    if (!parent || parent.isDestroyed()) return false
    const result = await adapter.showMessageBox(parent, dialogOptions)

    if (parent.isDestroyed() || !request.target.isValid()) return false

    return result.response === 1
  }
}

/** Electron main-process confirmation adapter bound to `BrowserWindow.fromId` and `dialog.showMessageBox`. */
export function createElectronWebPanelConfirm(): WebPanelConfirmFn {
  return async (request, dialogOptions) => {
    const { BrowserWindow, dialog } = await import("electron")

    const confirm = createNativeWebPanelConfirm({
      resolveWindow: (windowId) => BrowserWindow.fromId(windowId),
      showMessageBox: (parent, options) => dialog.showMessageBox(parent, { ...options, buttons: [...options.buttons] }),
    })

    return confirm(request, dialogOptions)
  }
}
