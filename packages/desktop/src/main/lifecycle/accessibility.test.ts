import { describe, expect, test } from "bun:test"
import { linuxAccessibilityRequested } from "./accessibility"

describe("linuxAccessibilityRequested", () => {
  test.each([
    { name: "ACCESSIBILITY_ENABLED enables", env: { ACCESSIBILITY_ENABLED: "1" }, expected: true },
    { name: "GNOME_ACCESSIBILITY enables", env: { GNOME_ACCESSIBILITY: "1" }, expected: true },
    { name: "QT_ACCESSIBILITY enables", env: { QT_ACCESSIBILITY: "1" }, expected: true },
    { name: "an explicit 0 disables", env: { ACCESSIBILITY_ENABLED: "0" }, expected: false },
    {
      name: "the first explicit value wins",
      env: { ACCESSIBILITY_ENABLED: "0", GNOME_ACCESSIBILITY: "1" },
      expected: false,
    },
    {
      name: "later variables still enable",
      env: { ACCESSIBILITY_ENABLED: "yes", GNOME_ACCESSIBILITY: "1" },
      expected: true,
    },
    { name: "unrelated values do not enable", env: { ACCESSIBILITY_ENABLED: "true" }, expected: false },
    { name: "an empty environment stays off", env: {}, expected: false },
  ])("$name", ({ env, expected }) => {
    expect(linuxAccessibilityRequested(env)).toBe(expected)
  })
})
