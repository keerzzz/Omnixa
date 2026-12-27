import { expect, test } from "bun:test"
import { DESKTOP_NATIVE_ENGLISH } from "@omnixa/app/i18n/desktop-native"
import {
  packageLabels,
  packageConfirmation,
  packageStorageConfirmation,
  packageTargetConfirmation,
} from "./package-confirmation"
import { Schema } from "effect"
import { LocalPackage } from "@omnixa/schema/local-package"
import { Location } from "@omnixa/schema/location"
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

test("native target actions bind the exact target and approval digest, with cancel selected in all three languages", () => {
  const target = Schema.decodeUnknownSync(Location.PublicInfo)({
    directory: "/approved/child\u202e",
    project: { id: "project", directory: "/approved", canonical: "/canonical" },
  })

  const connection = { server: "http://127.0.0.1:4400", instance: "instance" }

  try {
    for (const locale of ["en", "zh", "zht"] as const) {
      setNativeTranslations({ locale, messages: { ...DESKTOP_NATIVE_ENGLISH } })

      for (const action of ["register", "withdraw", "revoke"] as const) {
        const dialog = packageTargetConfirmation(connection, action, target, { id: "backend", digest: "a".repeat(64) })
        expect(dialog.defaultId).toBe(0)
        expect(dialog.cancelId).toBe(0)
        expect(dialog.buttons).toEqual([packageLabels().cancel, packageLabels()[action]])

        for (const value of [connection.server, connection.instance, "project", "/canonical", "a".repeat(64)])
          expect(dialog.detail).toContain(value)
        expect(dialog.detail).not.toContain("\u202e")
      }
    }
  } finally {
    setNativeTranslations({ locale: "en", messages: { ...DESKTOP_NATIVE_ENGLISH } })
  }
})

test("native storage review binds both versions and the exact target, defaults to cancel and never prints the snapshot", () => {
  const target = Schema.decodeUnknownSync(Location.PublicInfo)({
    directory: "/approved/child",
    project: { id: "project", directory: "/approved", canonical: "/approved" },
  })

  const source = {
    target,
    id: "acme.package",
    version: "1",
    serverID: "acme.service\u202e\nspoof",
    digest: "a".repeat(64),
    keyCount: 27,
    totalBytes: 4567,
    snapshotDigest: "f".repeat(64),
  }

  const destination = { version: "2", digest: "b".repeat(64) }
  const channel = { server: "http://127.0.0.1:4111", instance: "instance" }

  try {
    for (const [locale, retained, irreversible] of [
      ["en", "keeps the original data", "cannot be undone"],
      ["zh", "源版本的数据会保留", "无法恢复"],
      ["zht", "來源版本的資料會保留", "無法復原"],
    ] as const) {
      const messages = { ...DESKTOP_NATIVE_ENGLISH, "desktop.package.storage.clear": "Preview only" }
      setNativeTranslations({ locale, messages })
      const copy = packageStorageConfirmation(channel, { ...source, destination })
      const clear = packageStorageConfirmation(channel, source)

      for (const dialog of [copy, clear]) {
        expect(dialog).toMatchObject({ cancelId: 0, defaultId: 0, buttons: [packageLabels().cancel, dialog.message] })
        expect(dialog.message).not.toBe("Preview only")
        expect(dialog.detail).not.toContain(source.snapshotDigest)
        expect(dialog.detail).not.toContain(channel.instance)
        expect(dialog.detail).not.toContain("\u202e")

        for (const part of [target.directory, channel.server, source.id, "acme.service", source.digest, "27", "4567"])
          expect(dialog.detail).toContain(part)
      }

      expect(copy.detail).toContain(destination.digest)
      expect(copy.detail).toContain(retained)
      expect(clear.detail).not.toContain(destination.digest)
      expect(clear.detail).toContain(irreversible)
    }
  } finally {
    setNativeTranslations({ locale: "en", messages: { ...DESKTOP_NATIVE_ENGLISH } })
  }
})

test("ordinary package confirmation describes storage and separate execution admission", () => {
  const directory = "/approved/a"

  const release = {
    id: "backend",
    name: "Backend",
    version: "1",
    digest: "a".repeat(64),
    capabilities: ["window.settings", "server.rpc"],
  }

  const command = Schema.decodeUnknownSync(LocalPackage.Command)({
    ...release,
    action: "install",
    operation: "operation",
    confirmed: 0,
    window: 1,
    port: 2,
    before: null,
    location: { directory, project: { id: "a", directory, canonical: directory } },
  })

  const result = packageConfirmation(
    { server: "http://127.0.0.1:4400", instance: "instance", directories: [directory], lifecycle: true },
    command,
    release,
  )

  expect(result.detail).toContain(packageLabels().approval)
  expect(result.detail).toContain(packageLabels().storedOnly)
  expect(result.detail).not.toContain(packageLabels().code)
  expect(result.detail).not.toContain(packageLabels().serverCode)
})
