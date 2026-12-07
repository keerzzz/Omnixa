import { describe, expect, test } from "bun:test"
import { classifyLegacyFirstState, resolveMobileBtwTab } from "./model"

describe("btw mobile and legacy recovery", () => {
  test("resolves the active dynamic side-chat tab on mobile and returns to main when browsing", () => {
    expect(
      resolveMobileBtwTab({
        placement: "mobile",
        id: "main",
        browsing: false,
        open: ["main", "chat_1", "chat_2"],
        state: (id) => (id === "chat_2" ? "active" : "open"),
      }),
    ).toBe("chat_2")

    expect(
      resolveMobileBtwTab({
        placement: "mobile",
        id: "main",
        browsing: true,
        open: ["main", "chat_1", "chat_2"],
        state: (id) => (id === "chat_2" ? "active" : "open"),
      }),
    ).toBe("main")

    expect(
      resolveMobileBtwTab({
        placement: "side",
        id: "main",
        browsing: false,
        open: ["main", "chat_1"],
        state: () => "active",
      }),
    ).toBe("main")
  })

  test("classifies interrupted legacy first sends as unsubmitted only when target inbox and transcript are empty", async () => {
    expect(
      await classifyLegacyFirstState({
        attempted: false,
        inboxCount: 0,
        listMessages: () => Promise.resolve(0),
      }),
    ).toEqual({ state: "unsubmitted" })

    expect(
      await classifyLegacyFirstState({
        attempted: true,
        inboxCount: 0,
        listMessages: () => Promise.resolve(0),
      }),
    ).toEqual({ state: "unsubmitted" })

    expect(
      await classifyLegacyFirstState({
        attempted: true,
        inboxCount: 1,
        listMessages: () => Promise.resolve(0),
      }),
    ).toEqual({ state: "unknown" })

    expect(
      await classifyLegacyFirstState({
        attempted: true,
        inboxCount: 0,
        listMessages: () => Promise.resolve(2),
      }),
    ).toEqual({ state: "unknown" })
  })
})
