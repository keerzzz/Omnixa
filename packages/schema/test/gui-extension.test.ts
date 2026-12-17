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
