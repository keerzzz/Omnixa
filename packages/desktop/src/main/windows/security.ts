import type { BrowserWindow, HandlerDetails } from "electron"
import { isWebPanelUrl } from "../extension/web-panel-protocol"
import { SidecarCredentials } from "../service/sidecar-credentials"
import { addRendererHeaders, hasHeader, upsertHeader } from "./headers"
import { matchesRendererUrl } from "./scheme-url"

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
  once(event: "closed", listener: () => void): void
}

const rendererPermissions = new Set(["clipboard-sanitized-write", "notifications"])

const allowedWebContents = new WeakMap<PermissionSession, Set<number>>()

export function allowRendererPermissions(
  win: PermissionWindow,
  developmentUrl: () => string | undefined = () => undefined,
) {
  const session = win.webContents.session
  const webContentsId = win.webContents.id
  const existing = allowedWebContents.get(session)
  const allowed = existing ?? new Set<number>()

  if (!existing) {
    allowedWebContents.set(session, allowed)
    session.setPermissionRequestHandler((webContents, permission, callback, details) => {
      callback(
        rendererPermissions.has(permission) &&
          matchesRendererUrl(details.requestingUrl, false, developmentUrl()) &&
          allowed.has(webContents.id),
      )
    })
    session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      if (!rendererPermissions.has(permission)) return false

      if (webContents && !allowed.has(webContents.id)) return false

      return (
        matchesRendererUrl(details.requestingUrl, false, developmentUrl()) ||
        matchesRendererUrl(requestingOrigin, false, developmentUrl())
      )
    })
  }

  allowed.add(webContentsId)
  win.once("closed", () => {
    allowed.delete(webContentsId)
  })
}

export interface NavigationWebContents {
  setWindowOpenHandler(handler: (details: HandlerDetails) => { action: "deny" }): void
  on(event: "will-navigate", listener: (event: { preventDefault(): void }, url: string) => void): void
}

export interface NavigationWindow {
  readonly webContents: NavigationWebContents
  isDestroyed(): boolean
  once(event: "closed", listener: () => void): void
  off(event: "closed", listener: () => void): void
}

const navigationPolicyWired = new WeakSet<NavigationWindow>()

const windowOpenGuards = new WeakMap<NavigationWindow, Set<(details: HandlerDetails) => boolean>>()

export function hasNavigationPolicy(win: NavigationWindow) {
  return navigationPolicyWired.has(win)
}

/** Registers a pre-external-open guard on a window whose navigation policy is already wired. */
export function registerWindowOpenGuard(win: NavigationWindow, guard: (details: HandlerDetails) => boolean) {
  let guards = windowOpenGuards.get(win)

  if (!guards) {
    guards = new Set()
    windowOpenGuards.set(win, guards)
  }

  guards.add(guard)

  const remove = () => {
    guards.delete(guard)

    if (guards.size === 0) windowOpenGuards.delete(win)
  }

  win.once("closed", remove)

  return () => {
    if (!win.isDestroyed()) win.off("closed", remove)
    remove()
  }
}

export function wireNavigationPolicy(
  win: NavigationWindow,
  openExternalURL: (url: string) => void,
  developmentUrl: () => string | undefined = () => undefined,
) {
  navigationPolicyWired.add(win)
  win.webContents.setWindowOpenHandler((details) => {
    const guards = windowOpenGuards.get(win)

    if (guards) {
      for (const guard of guards) {
        if (guard(details)) return { action: "deny" }
      }
    }

    if (isWebPanelUrl(details.referrer.url)) return { action: "deny" }

    if (!matchesRendererUrl(details.url, false, developmentUrl())) openExternalURL(details.url)

    return { action: "deny" }
  })
  win.webContents.on("will-navigate", (event, url) => {
    if (matchesRendererUrl(url, false, developmentUrl())) return
    event.preventDefault()

    if (!isWebPanelUrl(url)) openExternalURL(url)
  })
}

export function wireRendererHeaders(win: BrowserWindow, developmentUrl: () => string | undefined = () => undefined) {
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
      const renderer = !!frame && frame.parent === null && matchesRendererUrl(frame.url, false, developmentUrl())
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

    addRendererHeaders(responseHeaders, { document: matchesRendererUrl(details.url, true, developmentUrl()) })
    callback({ responseHeaders })
  })
}
