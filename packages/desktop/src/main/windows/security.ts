import type { BrowserWindow } from "electron"
import { isWebPanelUrl } from "../extension/web-panel-protocol"
import { SidecarCredentials } from "../service/sidecar-credentials"
import { addRendererHeaders, hasHeader, upsertHeader } from "./headers"
import { isRendererUrl } from "./scheme-url"

export interface PermissionWebContents {
  readonly id: number
}

export interface PermissionSession {
  setPermissionRequestHandler(
    handler:
      | ((
          webContents: PermissionWebContents,
          permission: string,
          callback: (permissionGranted: boolean) => void,
          details: { readonly requestingUrl: string },
        ) => void)
      | null,
  ): void
  setPermissionCheckHandler(
    handler:
      | ((
          webContents: PermissionWebContents | null,
          permission: string,
          requestingOrigin: string,
          details: { readonly requestingUrl?: string },
        ) => boolean)
      | null,
  ): void
}

export interface PermissionWindow {
  readonly webContents: PermissionWebContents & { readonly session: PermissionSession }
  once(event: "closed", listener: () => void): unknown
}

const rendererPermissions = new Set(["clipboard-sanitized-write", "notifications"])
const allowedWebContents = new WeakMap<PermissionSession, Set<number>>()

export function allowRendererPermissions(win: PermissionWindow) {
  const session = win.webContents.session
  const webContentsId = win.webContents.id
  const existing = allowedWebContents.get(session)
  const allowed = existing ?? new Set<number>()

  if (!existing) {
    allowedWebContents.set(session, allowed)
    session.setPermissionRequestHandler((webContents, permission, callback, details) => {
      callback(
        rendererPermissions.has(permission) && isRendererUrl(details.requestingUrl) && allowed.has(webContents.id),
      )
    })
    session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      if (!rendererPermissions.has(permission)) return false

      if (webContents && !allowed.has(webContents.id)) return false

      return isRendererUrl(details.requestingUrl) || isRendererUrl(requestingOrigin)
    })
  }

  allowed.add(webContentsId)
  win.once("closed", () => {
    allowed.delete(webContentsId)
  })
}

export function wireNavigationPolicy(win: BrowserWindow, openExternalURL: (url: string) => unknown) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isRendererUrl(url)) openExternalURL(url)

    return { action: "deny" }
  })
  win.webContents.on("will-navigate", (event, url) => {
    if (isRendererUrl(url)) return
    event.preventDefault()
    openExternalURL(url)
  })
}

export function wireRendererHeaders(win: BrowserWindow) {
  // The renderer sends sidecar requests without credentials, so its GETs are CORS-simple and need no
  // preflight. Electron applies these listeners in Chromium's extraHeaders mode, after the CORS
  // decision, so adding Authorization here does not reintroduce one.
  //
  // Only the renderer's own top-level frame is credentialed. Other content in this session (web views,
  // embedded pages) can reach the same loopback origin and must not inherit its access. Requests with
  // no frame, such as from a service worker, are not credentialed either; the renderer registers none.
  win.webContents.session.webRequest.onBeforeSendHeaders(
    { urls: ["http://127.0.0.1/*", "http://localhost/*"] },
    (details, callback) => {
      const frame = details.frame
      const renderer = !!frame && frame.parent === null && isRendererUrl(frame.url)
      const authorization = renderer && SidecarCredentials.authorization(SidecarCredentials.get(), details.url)

      if (authorization && !hasHeader(details.requestHeaders, "Authorization")) {
        upsertHeader(details.requestHeaders, "Authorization", authorization)
      }

      callback({ requestHeaders: details.requestHeaders })
    },
  )
  win.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = details.responseHeaders ?? {}
    if (isWebPanelUrl(details.url)) {
      callback({ responseHeaders })
      return
    }
    addRendererHeaders(responseHeaders, { document: isRendererUrl(details.url, true) })
    callback({ responseHeaders })
  })
}
