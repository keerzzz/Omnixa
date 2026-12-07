import { describe, expect, test } from "bun:test"
import { isAllowedOpenApplication } from "./apps"

describe("isAllowedOpenApplication", () => {
  test("accepts only known desktop editor and terminal launchers per platform", () => {
    expect(isAllowedOpenApplication("Visual Studio Code", "darwin")).toBe(true)
    expect(isAllowedOpenApplication("Ghostty", "darwin")).toBe(true)
    expect(isAllowedOpenApplication("code", "linux")).toBe(true)
    expect(isAllowedOpenApplication("powershell", "win32")).toBe(true)
  })

  test("rejects arbitrary executables, shells, and file paths", () => {
    for (const candidate of [
      "/bin/sh",
      "/usr/bin/python3",
      "bash",
      "cmd.exe",
      "C:\\Windows\\System32\\cmd.exe",
      "../../../tmp/evil",
      "",
    ]) {
      expect(isAllowedOpenApplication(candidate, "linux")).toBe(false)
      expect(isAllowedOpenApplication(candidate, "darwin")).toBe(false)
      expect(isAllowedOpenApplication(candidate, "win32")).toBe(false)
    }
  })
})
