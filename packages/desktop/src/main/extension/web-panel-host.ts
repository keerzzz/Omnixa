import { MessageChannelMain, type BrowserWindow, type Event, type WebFrameMain } from "electron"
import { isRendererUrl } from "../windows/scheme-url"
import { attachWebPanelBridge } from "./web-panel-bridge"
import { isWebPanelUrl, type WebPanelRegistry } from "./web-panel-protocol"

export type WebPanelBridge = ReturnType<typeof attachWebPanelBridge>
export type WebPanelBridgeDeps = Parameters<typeof attachWebPanelBridge>[3]

export type WebPanelWindowSecurityStats = {
  readonly blockedNavigations: string[]
  readonly blockedPopups: string[]
  readonly blockedDownloads: string[]
}

export type WebPanelWindowSecurityOptions = {
  readonly onNavigationBlocked?: (url: string) => void
  readonly onPopupBlocked?: (url: string) => void
  readonly onDownloadBlocked?: (url: string) => void
}

export type WebPanelPortHandoffInput = {
  readonly win: BrowserWindow
  readonly registry: WebPanelRegistry
  readonly mountID: string
  readonly epoch: number
  readonly bridgeDeps: WebPanelBridgeDeps
  readonly portChannel: string
}

export type WebPanelPortHandoffResult =
  | {
      readonly granted: true
      readonly bridge: WebPanelBridge
      readonly frameToken: string
      readonly frameTreeNodeId: number
    }
  | { readonly granted: false }

/**
 * Host-owned port handoff gate: verifies the live host window, actual Chromium child `WebFrameMain`,
 * its real loaded document URL, and exclusive `(mountID, epoch, frameTreeNodeId)` ownership before
 * binding `(frameTreeNodeId, frameToken)`, attaching the allowlisted bridge, and transferring `port2`.
 */
export function handoffWebPanelPort(input: WebPanelPortHandoffInput): WebPanelPortHandoffResult {
  if (input.win.isDestroyed()) return { granted: false }
  const mount = input.registry.getMount(input.mountID)
  if (!mount || mount.windowID !== input.win.id || mount.epoch !== input.epoch || mount.hidden || mount.portHandedOff) {
    return { granted: false }
  }

  const mainFrame = input.win.webContents.mainFrame
  const otherFrameIds = new Set(
    input.registry
      .listWindowMounts(input.win.id)
      .filter((candidate) => candidate.mountID !== mount.mountID && candidate.frameTreeNodeId !== undefined)
      .map((candidate) => candidate.frameTreeNodeId!),
  )
  const matchingFrames = mainFrame.framesInSubtree.filter(
    (frame) =>
      frame !== mainFrame &&
      frame.parent === mainFrame &&
      !frame.detached &&
      !frame.isDestroyed() &&
      frame.url === mount.entryUrl &&
      !otherFrameIds.has(frame.frameTreeNodeId) &&
      (mount.frameTreeNodeId === undefined || frame.frameTreeNodeId === mount.frameTreeNodeId),
  )
  if (matchingFrames.length !== 1) return { granted: false }

  const targetFrame = matchingFrames[0]!
  const claimed = input.registry.claimPortHandoff(
    input.mountID,
    input.epoch,
    targetFrame.url,
    targetFrame.frameToken,
    targetFrame.frameTreeNodeId,
  )
  if (!claimed) return { granted: false }

  const channel = new MessageChannelMain()
  const bridge = attachWebPanelBridge(channel.port1, input.mountID, input.epoch, input.bridgeDeps)
  input.win.webContents.postMessage(
    input.portChannel,
    {
      mountID: input.mountID,
      epoch: input.epoch,
      entryUrl: mount.entryUrl,
      frameToken: targetFrame.frameToken,
    },
    [channel.port2],
  )
  return {
    granted: true,
    bridge,
    frameToken: targetFrame.frameToken,
    frameTreeNodeId: targetFrame.frameTreeNodeId,
  }
}

/**
 * Wires host-owned BrowserWindow security gates for isolated Web Panel subframes:
 * - allows only the single initial entry navigation for each live direct child mount frame;
 * - intercepts all subsequent subframe navigations (including same-entry reloads and cross-panel
 *   navigations) as well as top-level escapes, immediately revoking the offending mount/nonce/bridge;
 * - denies popup windows (`setWindowOpenHandler`) and downloads (`will-download`) originating from Web Panels;
 * - releases all mounts bound to the window when it closes.
 */
export function wireWebPanelWindowSecurity(
  win: BrowserWindow,
  registry: WebPanelRegistry,
  options: WebPanelWindowSecurityOptions = {},
) {
  const windowID = win.id
  const winSession = win.webContents.session
  const stats: WebPanelWindowSecurityStats = {
    blockedNavigations: [],
    blockedPopups: [],
    blockedDownloads: [],
  }

  const onWillNavigate = (event: Event, url: string) => {
    if (isRendererUrl(url)) return
    event.preventDefault()
    stats.blockedNavigations.push(url)
    registry.revokeWindow(windowID)
    options.onNavigationBlocked?.(url)
  }

  const onWillFrameNavigate = (
    event: Event & { readonly url: string; readonly isMainFrame: boolean; readonly frame: WebFrameMain | null },
  ) => {
    if (event.isMainFrame) {
      if (isRendererUrl(event.url)) return
      event.preventDefault()
      stats.blockedNavigations.push(event.url)
      registry.revokeWindow(windowID)
      options.onNavigationBlocked?.(event.url)
      return
    }

    const frame = event.frame
    const boundMount = frame ? registry.findMountByFrame(windowID, frame.frameTreeNodeId, frame.frameToken) : undefined
    if (boundMount) {
      // Once a subframe is bound to a mount, any subsequent navigation (including same-entry reload
      // or navigating to another mount's entry URL) is blocked and immediately revokes that mount.
      event.preventDefault()
      stats.blockedNavigations.push(event.url)
      registry.revokeMount(boundMount.mountID, "navigation_blocked")
      options.onNavigationBlocked?.(event.url)
      return
    }

    if (
      frame &&
      !isWebPanelUrl(frame.url) &&
      frame.parent === win.webContents.mainFrame &&
      isWebPanelUrl(event.url) &&
      registry.claimInitialNavigation(windowID, event.url, frame.frameTreeNodeId)
    ) {
      return
    }

    event.preventDefault()
    stats.blockedNavigations.push(event.url)
    registry.revokeByNavigation(windowID, frame?.frameTreeNodeId, frame?.frameToken)
    options.onNavigationBlocked?.(event.url)
  }

  const onDidFrameNavigate = (
    _event: Event,
    url: string,
    _httpResponseCode: number,
    _httpStatusText: string,
    isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number,
  ) => {
    if (isMainFrame || !isWebPanelUrl(url) || win.isDestroyed()) return
    const frame = win.webContents.mainFrame.framesInSubtree.find(
      (candidate) => candidate.processId === frameProcessId && candidate.routingId === frameRoutingId,
    )
    if (!frame || frame.parent !== win.webContents.mainFrame) return
    if (registry.findMountByFrame(windowID, frame.frameTreeNodeId, frame.frameToken)) return
    registry.claimInitialNavigation(windowID, url, frame.frameTreeNodeId)
  }

  const onWillDownload = (event: Event, item: { getURLChain?: () => string[]; getURL: () => string }) => {
    const chain = item.getURLChain?.() ?? [item.getURL()]
    const fromPanel =
      chain.some((candidate) => isWebPanelUrl(candidate)) || registry.listWindowMounts(windowID).length > 0
    if (!fromPanel) return
    event.preventDefault()
    const url = item.getURL()
    stats.blockedDownloads.push(url)
    options.onDownloadBlocked?.(url)
  }

  const onClosed = () => {
    registry.revokeWindow(windowID)
    winSession.off("will-download", onWillDownload)
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    stats.blockedPopups.push(url)
    options.onPopupBlocked?.(url)
    return { action: "deny" }
  })
  win.webContents.on("will-navigate", onWillNavigate)
  win.webContents.on("will-frame-navigate", onWillFrameNavigate)
  win.webContents.on("did-frame-navigate", onDidFrameNavigate)
  winSession.on("will-download", onWillDownload)
  win.once("closed", onClosed)

  return {
    stats,
    dispose() {
      winSession.off("will-download", onWillDownload)
      if (!win.isDestroyed()) {
        win.off("closed", onClosed)
        win.webContents.off("will-navigate", onWillNavigate)
        win.webContents.off("will-frame-navigate", onWillFrameNavigate)
        win.webContents.off("did-frame-navigate", onDidFrameNavigate)
      }
      registry.revokeWindow(windowID)
    },
  }
}
