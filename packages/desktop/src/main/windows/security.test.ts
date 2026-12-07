import { describe, expect, test } from "bun:test"
import { allowRendererPermissions, type PermissionSession, type PermissionWindow } from "./security"

type RequestHandler = NonNullable<Parameters<PermissionSession["setPermissionRequestHandler"]>[0]>
type CheckHandler = NonNullable<Parameters<PermissionSession["setPermissionCheckHandler"]>[0]>

function fakeSession() {
  const handlers: { request?: RequestHandler; check?: CheckHandler } = {}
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
