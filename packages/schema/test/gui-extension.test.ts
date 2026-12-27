import { describe, expect, test } from "bun:test"
import { Option, Schema } from "effect"
import { GuiExtension } from "../src/gui-extension.js"

const decode = Schema.decodeUnknownOption(GuiExtension.WebPanelManifest, { onExcessProperty: "error" })

const validManifest = {
  schema: "omnixa.gui-extension/2",
  runtime: "web_panel",
  id: "acme.notes-panel",
  name: "Acme Notes",
  version: "1.0.0",
  webPanel: {
    entry: "panel/index.html",
    slot: "side_panel",
    title: "Notes",
  },
  capabilities: ["panel.storage", "session.context.read"],
}

describe("GuiExtension.WebPanelManifest (omnixa.gui-extension/2)", () => {
  test("accepts a valid web_panel manifest and defaults omitted capabilities to []", () => {
    const withCaps = decode(validManifest)
    expect(Option.isSome(withCaps)).toBe(true)
    if (Option.isSome(withCaps)) {
      expect(withCaps.value.schema).toBe("omnixa.gui-extension/2")
      expect(withCaps.value.runtime).toBe("web_panel")
      expect(withCaps.value.capabilities).toEqual(["panel.storage", "session.context.read"])
    }

    const { capabilities: _, ...withoutCaps } = validManifest
    const defaulted = decode(withoutCaps)
    expect(Option.isSome(defaulted)).toBe(true)
    if (Option.isSome(defaulted)) {
      expect(defaulted.value.capabilities).toEqual([])
    }
  })

  test("rejects any manifest containing a main field or other excess properties", () => {
    expect(Option.isNone(decode({ ...validManifest, main: "main.js" }))).toBe(true)
    expect(Option.isNone(decode({ ...validManifest, renderer: "renderer.js" }))).toBe(true)
  })

  test("rejects /1 schema, non-web_panel runtime, invalid slots, and non-html entrypoints", () => {
    expect(Option.isNone(decode({ ...validManifest, schema: "omnixa.gui-extension/1" }))).toBe(true)
    expect(Option.isNone(decode({ ...validManifest, runtime: "electron_main" }))).toBe(true)
    expect(Option.isNone(decode({ ...validManifest, webPanel: { ...validManifest.webPanel, slot: "titlebar" } }))).toBe(
      true,
    )
    expect(
      Option.isNone(decode({ ...validManifest, webPanel: { ...validManifest.webPanel, entry: "panel/index.js" } })),
    ).toBe(true)
  })

  test("rejects unknown or duplicate capabilities", () => {
    expect(Option.isNone(decode({ ...validManifest, capabilities: ["network.external"] }))).toBe(true)
    expect(Option.isNone(decode({ ...validManifest, capabilities: ["panel.storage", "panel.storage"] }))).toBe(true)
  })

  test("normalizes capabilities deterministically and detects reserved omnixa* ids", () => {
    expect(
      GuiExtension.normalizeWebPanelCapabilities(["session.intent.propose", "panel.storage", "session.context.read"]),
    ).toEqual(["panel.storage", "session.context.read", "session.intent.propose"])
    expect(GuiExtension.isReservedWebPanelId("omnixa.builtin")).toBe(true)
    expect(GuiExtension.isReservedWebPanelId("omnixa")).toBe(true)
    expect(GuiExtension.isReservedWebPanelId("acme.panel")).toBe(false)
  })
})

const managementPage = {
  ...validManifest,
  id: "acme.pool.panel",
  webPanel: { ...validManifest.webPanel, slot: "management_page", title: "Pool" },
  management: {
    server: { id: "acme.pool.server", packageID: "acme.pool" },
    page: "acme.pool.page",
    rpc: { id: "acme.pool.rpc", methods: ["listAccounts", "refreshBalance"] },
  },
  capabilities: ["panel.storage", "management.rpc"],
}

describe("GuiExtension.WebPanelManifest management_page slot", () => {
  test("accepts a management_page manifest with explicit backend binding and management.rpc capability", () => {
    const decoded = decode(managementPage)
    expect(Option.isSome(decoded)).toBe(true)
    if (Option.isSome(decoded)) {
      expect(decoded.value.webPanel.slot).toBe("management_page")
      expect(decoded.value.management?.server).toEqual({ id: "acme.pool.server", packageID: "acme.pool" })
      expect(decoded.value.management?.page).toBe("acme.pool.page")
      expect(decoded.value.management?.rpc).toEqual({
        id: "acme.pool.rpc",
        methods: ["listAccounts", "refreshBalance"],
      })
    }
  })

  test("requires management and management.rpc on management_page and forbids management on side_panel", () => {
    const { management: _management, ...withoutManagement } = managementPage
    expect(Option.isNone(decode(withoutManagement))).toBe(true)
    expect(
      Option.isNone(
        decode({
          ...managementPage,
          capabilities: ["panel.storage"],
        }),
      ),
    ).toBe(true)
    expect(Option.isNone(decode({ ...validManifest, management: managementPage.management }))).toBe(true)
  })

  test("rejects reserved or malformed backend identity, path-like pages, and invalid method lists", () => {
    const withServer = (server: { id: string; packageID: string }) =>
      decode({ ...managementPage, management: { ...managementPage.management, server } })
    expect(Option.isNone(withServer({ id: "omnixa.pool", packageID: "acme.pool" }))).toBe(true)
    expect(Option.isNone(withServer({ id: "acme.pool.server", packageID: "Acme.Pool" }))).toBe(true)
    expect(Option.isNone(withServer({ id: "", packageID: "acme.pool" }))).toBe(true)
    expect(Option.isNone(withServer({ id: "acme.pool.server", packageID: "acme/pool" }))).toBe(true)

    const withPage = (page: string) => decode({ ...managementPage, management: { ...managementPage.management, page } })
    for (const page of ["", "a/b", "a\\b", "..", "a..b", "a\u0000b", "a\nb"]) {
      expect(Option.isNone(withPage(page)), page).toBe(true)
    }
    expect(Option.isSome(withPage("acme.pool.management"))).toBe(true)

    const withMethods = (methods: string[]) =>
      decode({ ...managementPage, management: { ...managementPage.management, rpc: { id: "acme.pool.rpc", methods } } })
    expect(Option.isNone(withMethods([]))).toBe(true)
    expect(Option.isNone(withMethods(["listAccounts", "listAccounts"]))).toBe(true)
    expect(Option.isNone(withMethods(["list\u0007"]))).toBe(true)
    expect(Option.isNone(withMethods(["a".repeat(129)]))).toBe(true)
    expect(
      Option.isNone(decode({ ...managementPage, management: { ...managementPage.management, page: undefined } })),
    ).toBe(true)
  })
})

describe("GuiExtension.executableKind backend management decoupling", () => {
  const localBase = {
    schema: "omnixa.local-package/1" as const,
    id: "acme.pool",
    name: "Acme Pool",
    version: "1.0.0",
    hostVersion: "0.0.28",
    assets: [],
  }

  test("admits a server-only package declaring management.rpc without renderer or window.settings", () => {
    const manifest = {
      ...localBase,
      capabilities: ["server.rpc"],
      server: { id: "acme.pool.server", entry: "server/index.js", imports: ["@omnixa/plugin"] },
      management: { rpc: "acme.pool.rpc" },
    }
    const decoded = Schema.decodeUnknownOption(GuiExtension.LocalPackage)(manifest)
    expect(Option.isSome(decoded)).toBe(true)
    if (Option.isSome(decoded)) expect(GuiExtension.executableKind(decoded.value)).toBe("managed")
  })

  test("still requires renderer, window.settings, and server when management.page is declared", () => {
    const serverOnlyWithPage = {
      ...localBase,
      capabilities: ["server.rpc", "window.settings"],
      server: { id: "acme.pool.server", entry: "server/index.js", imports: ["@omnixa/plugin"] },
      management: { rpc: "acme.pool.rpc", page: "acme.pool.page" },
    }
    const decodedServerOnly = Schema.decodeUnknownOption(GuiExtension.LocalPackage)(serverOnlyWithPage)
    expect(Option.isSome(decodedServerOnly)).toBe(true)
    if (Option.isSome(decodedServerOnly)) expect(GuiExtension.executableKind(decodedServerOnly.value)).toBeUndefined()
    const complete = {
      ...localBase,
      capabilities: ["server.rpc", "window.settings"],
      renderer: "renderer.cjs",
      imports: { renderer: ["@omnixa/gui-extensions/sdk"] },
      server: { id: "acme.pool.server", entry: "server/index.js", imports: ["@omnixa/plugin"] },
      management: { rpc: "acme.pool.rpc", page: "acme.pool.page" },
    }
    const decodedComplete = Schema.decodeUnknownOption(GuiExtension.LocalPackage)(complete)
    expect(Option.isSome(decodedComplete)).toBe(true)
    if (Option.isSome(decodedComplete)) expect(GuiExtension.executableKind(decodedComplete.value)).toBe("managed")
  })

  test("requires server and server.rpc for rpc-only management and rejects serverless management", () => {
    const serverless = { ...localBase, capabilities: ["server.rpc"], management: { rpc: "acme.pool.rpc" } }
    const decodedServerless = Schema.decodeUnknownOption(GuiExtension.LocalPackage)(serverless)
    expect(Option.isSome(decodedServerless)).toBe(true)
    if (Option.isSome(decodedServerless)) expect(GuiExtension.executableKind(decodedServerless.value)).toBeUndefined()
    const withoutRpcCap = {
      ...localBase,
      capabilities: ["server.provider"],
      server: { id: "acme.pool.server", entry: "server/index.js", imports: ["@omnixa/plugin"] },
      management: { rpc: "acme.pool.rpc" },
    }
    const decodedWithoutRpc = Schema.decodeUnknownOption(GuiExtension.LocalPackage)(withoutRpcCap)
    expect(Option.isSome(decodedWithoutRpc)).toBe(true)
    if (Option.isSome(decodedWithoutRpc)) expect(GuiExtension.executableKind(decodedWithoutRpc.value)).toBeUndefined()
  })
})
