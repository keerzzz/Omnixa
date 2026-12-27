import { app, BrowserWindow, dialog } from "electron"
import { DatabaseSync } from "node:sqlite"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { PackageStore } from "@omnixa/plugin/package-store"
import { PackageDatabase } from "@omnixa/plugin/package-database"
import type { LifecycleResult, StoragePreview } from "@omnixa/plugin/package-lifecycle"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { AbsolutePath } from "@omnixa/schema/schema"
import { CHANNEL, VERSION } from "../constants"
import { trustedNativeT } from "../native/translations"
import {
  packageLabels,
  packageConfirmation,
  packageStorageConfirmation,
  packageTargetConfirmation,
} from "./package-confirmation"
import { packageChannel, revokePackageWindows } from "../service/package-sidecar"
import { SidecarCredentials } from "../service/sidecar-credentials"
import { openOrdinaryPackageChannel } from "../service/package-channel"
import type { ExtensionHost } from "./host"
import { createPackageManager, type ActiveAttempt } from "./local-package"
import { managementBuildTrust } from "../service/management-identity"
import { legacyStorage } from "../../shared/legacy-storage"

const importDigests = managementBuildTrust?.isolated?.packages
  .filter((item) => item.packageID === legacyStorage.id)
  .map((item) => item.digest)

const windowAttempts = new Map<string, ActiveAttempt>()

let ordinary: ReturnType<typeof openOrdinaryPackageChannel> | undefined

let mirror: PackageDatabase | undefined

function ordinaryStore() {
  if (mirror) return mirror
  mirror = PackageDatabase.open({ data: app.getPath("userData"), channel: `desktop-${CHANNEL}`, version: VERSION })
  app.once("will-quit", () => mirror?.close())

  return mirror
}

export function matchesOrdinarySelection(
  location: LocalPackage.Inventory["location"],
  selection: LocalPackage.Selection,
) {
  try {
    const store = ordinaryStore().store
    const { id, digest } = selection.selected

    return (
      store.enabled(location, id, digest) &&
      isDeepStrictEqual(
        store.list(location).find((row) => row.selected.id === id),
        selection,
      )
    )
  } catch {
    return false
  }
}

type RevokePanels = (instance: string, directory: string, id?: string, digest?: string) => void

function ordinaryChannel() {
  const sidecar = SidecarCredentials.get()

  if (ordinary && ordinary.sidecar === sidecar && ordinary.connection()) return ordinary

  if (ordinary) {
    ordinary.close()
    revokePackageWindows(ordinary.session.instance)
    ordinary = undefined
  }

  if (!sidecar?.lifecycle) return undefined
  ordinary = openOrdinaryPackageChannel(sidecar)
  const instance = ordinary.session.instance
  ordinary.signal.addEventListener("abort", () => revokePackageWindows(instance), { once: true })

  return ordinary
}

export async function ordinaryConnection(): Promise<LocalPackage.Connection | null> {
  const channel = ordinaryChannel()
  const connection = channel?.connection()

  if (!channel || !connection) return null
  const result = await channel.session.control({ action: "targets" })

  if (!channel.connection() || result.action !== "targets") throw new Error("connectionChanged")

  return {
    ...connection,
    storageImportDigests: importDigests,
    directories: [...new Set(result.targets.filter((row) => row.active).map((row) => row.target.directory))],
    inactiveDirectories: [...new Set(result.targets.filter((row) => !row.active).map((row) => row.target.directory))],
  }
}

/** Native controls own path selection, wording and confirmation; renderer input only selects an existing action. */
export async function ordinaryTarget(
  input:
    | { action: "register" }
    | { action: "withdraw"; directory: string }
    | { action: "revoke"; directory: string; id: string; digest: string },
  caller: () => { window: number; port: number },
  reconnect: () => Promise<void>,
  revokePanels: RevokePanels,
) {
  const channel = ordinaryChannel()
  const connection = channel?.connection()
  const origin = caller()
  const parent = BrowserWindow.fromId(origin.window)

  if (!channel || !connection || !parent) throw new Error("unavailable")

  const checkWindow = () => {
    if (!isDeepStrictEqual(origin, caller()) || parent.isDestroyed()) throw new Error("connectionChanged")
  }

  const check = () => {
    checkWindow()

    if (ordinaryChannel() !== channel || !channel.connection()) throw new Error("connectionChanged")
  }

  const control = async (command: Parameters<typeof channel.session.control>[0]) => {
    check()
    const result = await channel.session.control(command)
    checkWindow()

    return result
  }

  const text = packageLabels()

  const subject =
    input.action === "register"
      ? await (async () => {
          const selection = await dialog.showOpenDialog(parent, { title: text.register, properties: ["openDirectory"] })
          check()

          if (selection.canceled || selection.filePaths.length !== 1) throw new Error("canceled")
          const inspected = await control({ action: "inspect", directory: AbsolutePath.make(selection.filePaths[0]) })
          check()

          if (inspected.action !== "inspect") throw new Error("wrongTarget")

          return { target: inspected.target, identities: inspected.identities, registration: "" }
        })()
      : await (async () => {
          const result = await control({ action: "targets" })
          check()

          if (result.action !== "targets") throw new Error("wrongTarget")
          const targets = result.targets.filter((row) => row.target.directory === input.directory)

          if (targets.length === 0) throw new Error("notFound")

          if (targets.length === 1) return targets[0]

          const choice = await dialog.showMessageBox(parent, {
            type: "question",
            title: text.title,
            message: text.chooseTarget,
            detail: targets
              .map(
                (row, index) =>
                  `${index + 1}\n${packageTargetConfirmation(connection, input.action, row.target).detail}`,
              )
              .join("\n\n"),
            buttons: [text.cancel, ...targets.map((_, index) => String(index + 1))],
            cancelId: 0,
            defaultId: 0,
            noLink: true,
          })

          check()

          if (choice.response < 1 || choice.response > targets.length) throw new Error("canceled")

          return targets[choice.response - 1]
        })()

  const frozen =
    input.action === "revoke"
      ? await (async () => {
          const inventory = await channel.request({
            instance: connection.instance,
            directory: subject.target.directory,
          })

          check()

          if (!isDeepStrictEqual(inventory.location, subject.target)) throw new Error("wrongTarget")
          const before = inventory.packages.find((row) => row.selected.id === input.id)

          if (
            !before ||
            ![before.selected, before.candidate, before.recovery].some((release) => release?.digest === input.digest)
          )
            throw new Error("staleSelection")

          return before
        })()
      : undefined

  const result = await dialog.showMessageBox(
    parent,
    packageTargetConfirmation(connection, input.action, subject.target, input.action === "revoke" ? input : undefined),
  )

  check()

  if (result.response !== 1) throw new Error("canceled")
  const confirmation = { operation: randomUUID(), confirmed: Date.now(), ...origin }
  const database = ordinaryStore()

  if (input.action !== "register")
    revokePanels(
      connection.instance,
      subject.target.directory,
      input.action === "revoke" ? input.id : undefined,
      input.action === "revoke" ? input.digest : undefined,
    )

  if (input.action !== "register")
    revokePackageWindows(
      connection.instance,
      subject.target.directory,
      input.action === "revoke" ? input.id : undefined,
      input.action === "revoke" ? input.digest : undefined,
    )

  if (input.action === "revoke") {
    const inventory = await channel.request({ instance: connection.instance, directory: subject.target.directory })
    check()

    if (!isDeepStrictEqual(inventory.location, subject.target)) throw new Error("wrongTarget")

    if (
      !frozen ||
      !isDeepStrictEqual(
        inventory.packages.find((row) => row.selected.id === input.id),
        frozen,
      )
    )
      throw new Error("staleSelection")

    const reply = await control({
      action: "revoke",
      target: subject.target,
      id: input.id,
      digest: input.digest,
      before: frozen,
      ...confirmation,
    })

    check()

    if (reply.action !== "revoke" || reply.operation !== confirmation.operation) throw new Error("connectionChanged")
    database.revokeApproval({
      target: subject.target,
      id: input.id,
      digest: input.digest,
      instance: connection.instance,
      assertCurrent: check,
      ...confirmation,
    })

    return
  }

  if (input.action === "register" && !subject.identities) throw new Error("wrongTarget")

  const reply: LifecycleResult =
    input.action === "register" && subject.identities
      ? await control({ action: "register", target: subject.target, identities: subject.identities, ...confirmation })
      : await control({
          action: "withdraw",
          target: subject.target,
          registration: subject.registration,
          ...confirmation,
        })

  if (
    (reply.action !== "register" && reply.action !== "withdraw") ||
    reply.action !== input.action ||
    reply.operation !== confirmation.operation
  )
    throw new Error("connectionChanged")
  await reconnect()
  checkWindow()
  const replacement = ordinaryChannel()
  const after = replacement?.connection()

  if (!replacement || !after || after.instance !== connection.instance || after.server !== connection.server)
    throw new Error("connectionChanged")

  if (replacement === channel || replacement.session.leaseID === channel.session.leaseID)
    throw new Error("connectionChanged")
  const renewed = await replacement.session.control({ action: "targets" })
  checkWindow()

  if (!replacement.connection() || renewed.action !== "targets") throw new Error("connectionChanged")

  if (
    !isDeepStrictEqual(
      [...after.directories].sort(),
      [...new Set(renewed.targets.filter((row) => row.active).map((row) => row.target.directory))].sort(),
    )
  )
    throw new Error("outOfSync")

  const assertCurrent = () => {
    checkWindow()

    if (ordinaryChannel() !== replacement || !replacement.connection()) throw new Error("connectionChanged")
  }

  if (input.action === "register") {
    if (
      !subject.identities ||
      !renewed.targets.some(
        (row) =>
          row.active &&
          row.registration === confirmation.operation &&
          isDeepStrictEqual(row.target, subject.target) &&
          isDeepStrictEqual(row.identities, subject.identities),
      )
    )
      throw new Error("outOfSync")
    database.confirmTarget({
      target: subject.target,
      identities: subject.identities,
      instance: connection.instance,
      assertCurrent,
      ...confirmation,
    })

    return
  }

  if (renewed.targets.some((row) => row.active && isDeepStrictEqual(row.target, subject.target)))
    throw new Error("outOfSync")

  if (database.targets().some((target) => isDeepStrictEqual(target, subject.target)))
    database.revokeTarget({ target: subject.target, instance: connection.instance, assertCurrent, ...confirmation })
}

let storage: { db: DatabaseSync; value: PackageStore; approvedKey: string } | undefined

function store(approved?: readonly string[]) {
  const approvedKey = approved ? [...approved].sort().join(",") : ""

  if (storage) {
    if (storage.approvedKey !== approvedKey)
      storage = { db: storage.db, value: new PackageStore(storage.db, VERSION, approved), approvedKey }

    return storage.value
  }

  const db = new DatabaseSync(path.join(app.getPath("userData"), "packages.sqlite"))
  app.once("will-quit", () => db.close())
  storage = { db, value: new PackageStore(db, VERSION, approved), approvedKey }

  return storage.value
}

export function packageDialog(
  host: ExtensionHost,
  caller: () => { window: number; port: number },
  revokePanels: RevokePanels,
) {
  const pilot = packageChannel()
  const ordinary = pilot ? undefined : ordinaryChannel()
  const channel = pilot ?? ordinary
  const parent = BrowserWindow.fromId(caller().window)

  if (!channel || !parent) throw new Error("unavailable")
  const connection = channel.connection()
  const approved = connection?.approvedDigests ?? (connection?.approvedDigest ? [connection.approvedDigest] : undefined)
  const database = ordinary ? ordinaryStore() : undefined
  const storage = database?.store ?? store(approved)

  const managerOptions: Parameters<typeof createPackageManager>[0] = {
    store: storage,
    attempts: windowAttempts,
    current: () => (pilot ? packageChannel()?.connection() : ordinaryChannel()?.connection()),
    caller,
    revoke: (...args) => {
      revokePanels(...args)
      revokePackageWindows(...args)
    },
    request: (input, capabilities) => (ordinary ? ordinary.request(input, capabilities) : channel.request(input)),
    preview: host.preview,
    async confirm(command, release) {
      const connection = channel.connection()

      if (!connection) return false
      const result = await dialog.showMessageBox(parent, packageConfirmation(connection, command, release))

      return result.response === 1
    },
  }

  if (ordinary && database) {
    managerOptions.database = database
    managerOptions.authority = () => (ordinaryChannel() === ordinary ? ordinary.session : undefined)
    managerOptions.isolated = Boolean(managementBuildTrust?.isolated)
    managerOptions.storage = {
      control: ordinary.session.control,
      importDigests,
      async pick() {
        if (parent.isDestroyed() || parent.id !== caller().window) throw new Error("connectionChanged")

        const selection = await dialog.showOpenDialog(parent, {
          title: trustedNativeT("desktop.package.storage.pick"),
          properties: ["openDirectory"],
        })

        if (parent.isDestroyed() || parent.id !== caller().window) throw new Error("connectionChanged")

        if (!selection.canceled && selection.filePaths.length === 1) return selection.filePaths[0]

        return undefined
      },
      async confirm(preview: StoragePreview, directory?: string) {
        const current = ordinary.connection()

        if (!current || parent.isDestroyed() || parent.id !== caller().window) throw new Error("connectionChanged")
        const result = await dialog.showMessageBox(parent, packageStorageConfirmation(current, preview, directory))

        if (parent.isDestroyed() || parent.id !== caller().window) throw new Error("connectionChanged")

        return result.response === 1
      },
    }
  }

  const manager = createPackageManager(managerOptions)

  return {
    run: manager.run,
    storageList: manager.storageList,
    changeStorage: manager.changeStorage,
    confirmWindow: manager.confirmWindow,
    async save(input: LocalPackage.Target & { digest: string }) {
      const origin = caller()

      const check = () => {
        if (
          parent.isDestroyed() ||
          !isDeepStrictEqual(origin, caller()) ||
          (ordinary && (ordinaryChannel() !== ordinary || !ordinary.connection()))
        )
          throw new Error("connectionChanged")
      }

      check()
      const before = await manager.run({ ...input, action: "list" })
      check()
      const selected = before.desktop.find((row) => row.selected.digest === input.digest)?.selected

      if (!selected) throw new Error("notFound")

      const result = await dialog.showSaveDialog(parent, {
        title: packageLabels().export,
        defaultPath: `${selected.id}-${selected.digest.slice(0, 12)}.ocdx`,
        filters: [{ name: "Omnixa", extensions: ["ocdx"] }],
      })

      check()

      if (result.canceled || !result.filePath) return false
      const after = await manager.run({ ...input, action: "list" })
      check()

      if (!after.desktop.some((row) => row.selected.digest === input.digest)) throw new Error("staleSelection")
      await writeFile(result.filePath, storage.export(after.location, input.digest), { flag: "wx" })

      return true
    },
  }
}
