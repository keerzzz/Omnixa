import { BrowserWindow } from "electron"
import type { DesktopEvent } from "../../shared/ipc-rpc/events"
import { WebPanelPortChannel } from "../../shared/ipc-transport"
import { emitIpcEvent } from "../ipc-events"
import { getMainWindows, onMainWindow } from "../windows"
import {
  handoffWebPanelPort,
  wireWebPanelWindowSecurity,
  type WebPanelBridge,
  type WebPanelBridgeDeps,
} from "./web-panel-host"
import type { WebPanelRegistry } from "./web-panel-protocol"

export type WebPanelHostWindow = {
  readonly id: number
  readonly webContents: {
    readonly isDestroyed: () => boolean
  }
  readonly isDestroyed: () => boolean
  readonly once: (event: "closed", listener: () => void) => unknown
}

export type WebPanelServiceWindows = {
  readonly listMainWindows: () => readonly WebPanelHostWindow[]
  readonly getWindowById: (windowID: number) => WebPanelHostWindow | null | undefined
  readonly onMainWindow: (listener: (win: WebPanelHostWindow) => void) => () => void
  readonly emitEvent?: (win: WebPanelHostWindow, event: DesktopEvent) => void
  readonly wireWindowSecurity: (
    win: WebPanelHostWindow,
    registry: WebPanelRegistry,
    options: { readonly onNavigationBlocked: () => void },
  ) => { readonly dispose: () => void }
  readonly handoffPort: (input: {
    readonly win: WebPanelHostWindow
    readonly registry: WebPanelRegistry
    readonly mountID: string
    readonly epoch: number
    readonly bridgeDeps: WebPanelBridgeDeps
  }) => { readonly granted: true; readonly bridge: WebPanelBridge } | { readonly granted: false }
}

/** Electron main-process window adapter for `createWebPanelService`. */
export function createElectronWebPanelWindows(): WebPanelServiceWindows {
  return {
    listMainWindows: () => getMainWindows(),
    getWindowById: (windowID) => BrowserWindow.fromId(windowID),
    onMainWindow: (listener) => onMainWindow((win) => listener(win)),
    emitEvent: (win, event) => {
      if (!(win instanceof BrowserWindow)) return
      emitIpcEvent(win.webContents, event)
    },
    wireWindowSecurity: (win, registry, options) => {
      if (!(win instanceof BrowserWindow)) return { dispose: () => {} }
      return wireWebPanelWindowSecurity(win, registry, options)
    },
    handoffPort: ({ win, registry, mountID, epoch, bridgeDeps }) => {
      if (!(win instanceof BrowserWindow)) return { granted: false }
      return handoffWebPanelPort({
        win,
        registry,
        mountID,
        epoch,
        portChannel: WebPanelPortChannel,
        bridgeDeps,
      })
    },
  }
}
