import { expect, test } from "bun:test"
import { DESKTOP_NATIVE_ENGLISH } from "@omnixa/app/i18n/desktop-native"
import { packageLabels, packageConfirmation } from "./package-confirmation"
import { Schema } from "effect"
import { LocalPackage } from "@omnixa/schema/local-package"
import { setNativeTranslations } from "../native/translations"

test("renderer translations cannot relabel a native package action", () => {
  const messages = { ...DESKTOP_NATIVE_ENGLISH, "desktop.package.remove": "Preview only" }
  setNativeTranslations({ locale: "zh", messages })
  try {
    expect(packageLabels().remove).toBe("卸载并保留用户数据")
  } finally {
    setNativeTranslations({ locale: "en", messages: { ...DESKTOP_NATIVE_ENGLISH } })
  }
})

test("native confirmation identifies the real target, neutralizes control characters and defaults to cancel", () => {
  const directory = "/approved/a\u202e\nnext"
  const project = { directory, canonical: directory, id: "project" }
  const release = { id: "notes", name: "Notes", version: "1", digest: "a".repeat(64), capabilities: ["asset.skill"] }
  const command = Schema.decodeUnknownSync(LocalPackage.Command)({
    ...release,
    operation: "operation",
    action: "install",
    location: { directory, project },
    window: 1,
    port: 2,
    confirmed: 0,
    before: null,
  })
  const result = packageConfirmation(
    { server: "http://127.0.0.1:4400", instance: "instance", directories: [directory] },
    command,
    release,
  )
  expect(result).toMatchObject({ cancelId: 0, defaultId: 0, buttons: ["Cancel", "Install without enabling"] })
  expect(result.detail).not.toContain("\u202e")
  expect(result.detail.split("\n")).toHaveLength(10)
  expect(result.detail).toContain(release.digest)
  expect(result.detail).toContain("asset.skill")
})

test("enabling the reviewed renderer discloses same-window execution and the exact originating window", () => {
  const directory = "/approved/a"
  const release = {
    id: "review",
    name: "Review",
    version: "1",
    digest: "c".repeat(64),
    capabilities: ["window.session.compose"],
  }
  const command = Schema.decodeUnknownSync(LocalPackage.Command)({
    ...release,
    operation: "operation",
    action: "enable",
    window: 37,
    port: 1,
    confirmed: 0,
    before: null,
    location: { directory, project: { id: "a", directory, canonical: directory } },
  })
  const result = packageConfirmation(
    { server: "http://127.0.0.1:4400", instance: "instance", directories: [directory], approvedDigest: release.digest },
    command,
    release,
  )
  expect(result.detail).toContain("Window  37")
  expect(result.detail).toContain("without a separate sandbox")
  expect(result.detail).toContain(release.digest)
  expect(result.defaultId).toBe(0)
})

test("switch and restore disclose unsandboxed runtime execution for generic window and server packages", () => {
  const directory = "/approved/a"
  const release = {
    id: "pool",
    name: "Pool",
    version: "2",
    digest: "d".repeat(64),
    capabilities: ["window.settings", "server.rpc"],
  }
  for (const action of ["switch", "restore"] as const) {
    const command = Schema.decodeUnknownSync(LocalPackage.Command)({
      ...release,
      operation: `op-${action}`,
      action,
      window: 12,
      port: 3,
      confirmed: 0,
      before: null,
      location: { directory, project: { id: "a", directory, canonical: directory } },
    })
    const result = packageConfirmation(
      { server: "http://127.0.0.1:4400", instance: "instance", directories: [directory] },
      command,
      release,
    )
    expect(result.detail).toContain("Window  12")
    expect(result.detail).toContain("without a separate sandbox")
    expect(result.detail).toContain("local Omnixa server process")
  }
})
