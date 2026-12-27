import type { HandlerDetails } from "electron"
import { describe, expect, test } from "bun:test"
import { matchesRendererUrl, rendererDevelopmentUrl } from "./scheme-url"
import {
  allowRendererPermissions,
  hasNavigationPolicy,
  registerWindowOpenGuard,
  wireNavigationPolicy,
  type NavigationWindow,
  type PermissionSession,
  type PermissionWindow,
} from "./security"

type RequestHandler = NonNullable<Parameters<PermissionSession["setPermissionRequestHandler"]>[0]>

type CheckHandler = NonNullable<Parameters<PermissionSession["setPermissionCheckHandler"]>[0]>

type PermissionHandlers = { request?: RequestHandler; check?: CheckHandler }

function fakeSession() {
  const handlers: PermissionHandlers = {}

  const session: PermissionSession = {
    setPermissionRequestHandler(handler) {
      handlers.request = handler ?? undefined
    },
    setPermissionCheckHandler(handler) {
      handlers.check = handler ?? undefined
    },
  }

  return { session, handlers }
}

function fakeWindow(session: PermissionSession, id: number) {
  const listeners = new Map<string, () => void>()

  const win: PermissionWindow = {
    webContents: { id, session },
    once(event, listener) {
      listeners.set(event, listener)

      return win
    },
  }

  return {
    win,
    close: () => listeners.get("closed")?.(),
  }
}

describe("allowRendererPermissions", () => {
  test.each([true, false])(
    "trusts development origins only in source runs across later environment imports (packaged=%s)",
    (packaged) => {
      const environment = { ELECTRON_RENDERER_URL: "http://localhost:5173" }
      const developmentUrl = () => rendererDevelopmentUrl(packaged, environment.ELECTRON_RENDERER_URL)
      const { session, handlers } = fakeSession()
      const win = fakeWindow(session, 401)
      allowRendererPermissions(win.win, developmentUrl)

      const request = (url: string) => {
        let granted = false
        handlers.request?.(
          { id: 401 },
          "notifications",
          (result) => {
            granted = result
          },
          { requestingUrl: url },
        )

        return granted
      }

      expect(request("http://localhost:5173/index.html")).toBe(!packaged)
      expect(matchesRendererUrl("http://localhost:5173/index.html", true, developmentUrl())).toBe(!packaged)
      expect(request("oc://renderer/index.html")).toBe(true)

      Object.assign(environment, { ELECTRON_RENDERER_URL: "http://localhost:8181" })

      expect(request("http://localhost:5173/index.html")).toBe(false)
      expect(request("http://localhost:8181/index.html")).toBe(!packaged)
      expect(handlers.check?.({ id: 401 }, "notifications", "http://localhost:8181", {})).toBe(!packaged)
      expect(matchesRendererUrl("http://localhost:8181/index.html", true, developmentUrl())).toBe(!packaged)
      expect(matchesRendererUrl("http://localhost:8181/module.js", true, developmentUrl())).toBe(false)
      expect(request("oc://ext-panel/nonce/index.html")).toBe(false)
      expect(request("oc://renderer/index.html")).toBe(true)
      win.close()
    },
  )

  test("preserves clipboard and notification permissions across multiple open windows until closed", () => {
    const { session, handlers } = fakeSession()
    const first = fakeWindow(session, 101)
    const second = fakeWindow(session, 202)

    allowRendererPermissions(first.win)
    allowRendererPermissions(second.win)

    const request = (id: number, permission: string, url: string) => {
      let granted = false
      handlers.request?.(
        { id },
        permission,
        (result) => {
          granted = result
        },
        { requestingUrl: url },
      )

      return granted
    }

    const check = (id: number, permission: string, origin: string) =>
      handlers.check?.({ id }, permission, origin, { requestingUrl: origin }) ?? false

    expect(request(101, "clipboard-sanitized-write", "oc://renderer/index.html")).toBe(true)
    expect(request(202, "notifications", "oc://renderer/index.html")).toBe(true)
    expect(request(303, "clipboard-sanitized-write", "oc://renderer/index.html")).toBe(false)
    expect(request(101, "media", "oc://renderer/index.html")).toBe(false)
    expect(request(101, "clipboard-sanitized-write", "https://example.com")).toBe(false)

    expect(check(101, "clipboard-sanitized-write", "oc://renderer")).toBe(true)
    expect(check(202, "notifications", "oc://renderer")).toBe(true)
    expect(check(303, "notifications", "oc://renderer")).toBe(false)

    first.close()
    expect(request(101, "clipboard-sanitized-write", "oc://renderer/index.html")).toBe(false)
    expect(check(101, "clipboard-sanitized-write", "oc://renderer")).toBe(false)
    expect(request(202, "notifications", "oc://renderer/index.html")).toBe(true)
    expect(check(202, "notifications", "oc://renderer")).toBe(true)
  })
})

describe("wireNavigationPolicy & registerWindowOpenGuard", () => {
  test("coordinates host external URLs with Web Panel popup guards without opening panel popups", () => {
    const opened: string[] = []
    let windowOpenHandler: ((details: HandlerDetails) => { action: "deny" }) | undefined
    const closeListeners: (() => void)[] = []
    const willNavigateListeners: ((event: { preventDefault(): void }, url: string) => void)[] = []

    const fakeWin: NavigationWindow = {
      isDestroyed: () => false,
      once(event: string, listener: () => void) {
        if (event === "closed") closeListeners.push(listener)

        return fakeWin
      },
      off(event: string, listener: () => void) {
        if (event === "closed") {
          const index = closeListeners.indexOf(listener)

          if (index >= 0) closeListeners.splice(index, 1)
        }

        return fakeWin
      },
      webContents: {
        setWindowOpenHandler(fn) {
          windowOpenHandler = fn
        },
        on(event, listener) {
          if (event === "will-navigate") willNavigateListeners.push(listener)

          return fakeWin.webContents
        },
      },
    }

    expect(hasNavigationPolicy(fakeWin)).toBe(false)
    wireNavigationPolicy(fakeWin, (url) => opened.push(url))
    expect(hasNavigationPolicy(fakeWin)).toBe(true)

    const blockedByGuard: string[] = []

    const stopGuard = registerWindowOpenGuard(fakeWin, (details) => {
      if (details.url === "https://blocked-by-guard.example") {
        blockedByGuard.push(details.url)

        return true
      }

      return false
    })

    const makeDetails = (url: string, referrerUrl: string): HandlerDetails => ({
      url,
      frameName: "_blank",
      features: "",
      disposition: "foreground-tab",
      referrer: { url: referrerUrl, policy: "no-referrer" },
    })

    expect(windowOpenHandler?.(makeDetails("https://docs.example.com", "oc://renderer/index.html"))).toEqual({
      action: "deny",
    })
    expect(windowOpenHandler?.(makeDetails("https://evil.example.com", "oc://ext-panel/abc/index.html"))).toEqual({
      action: "deny",
    })
    expect(windowOpenHandler?.(makeDetails("https://blocked-by-guard.example", "oc://renderer/index.html"))).toEqual({
      action: "deny",
    })

    expect(opened).toEqual(["https://docs.example.com"])
    expect(blockedByGuard).toEqual(["https://blocked-by-guard.example"])

    stopGuard()
    expect(windowOpenHandler?.(makeDetails("https://blocked-by-guard.example", "oc://renderer/index.html"))).toEqual({
      action: "deny",
    })
    expect(opened).toEqual(["https://docs.example.com", "https://blocked-by-guard.example"])

    // will-navigate never calls openExternalURL for oc://ext-panel/...
    let prevented = false
    willNavigateListeners.forEach((fn) =>
      fn(
        {
          preventDefault() {
            prevented = true
          },
        },
        "oc://ext-panel/abc/index.html",
      ),
    )
    expect(prevented).toBe(true)
    expect(opened).toEqual(["https://docs.example.com", "https://blocked-by-guard.example"])
  })
})
