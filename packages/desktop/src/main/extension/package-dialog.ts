import { app, BrowserWindow, dialog } from "electron"
import { DatabaseSync } from "node:sqlite"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { PackageStore } from "@omnixa/plugin/package-store"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { VERSION } from "../constants"
import { packageLabels, packageConfirmation } from "./package-confirmation"
import { packageChannel, revokePackageWindows } from "../service/package-sidecar"
import type { ExtensionHost } from "./host"
import { createPackageManager, type ActiveAttempt } from "./local-package"

const windowAttempts = new Map<string, ActiveAttempt>()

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

export function packageDialog(host: ExtensionHost, caller: () => { window: number; port: number }) {
  const channel = packageChannel()
  const parent = BrowserWindow.fromId(caller().window)
  if (!channel || !parent) throw new Error("unavailable")
  const connection = channel.connection()
  const approved = connection?.approvedDigests ?? (connection?.approvedDigest ? [connection.approvedDigest] : undefined)
  const storage = store(approved)
  const manager = createPackageManager({
    store: storage,
    attempts: windowAttempts,
    current: () => packageChannel()?.connection(),
    caller,
    revoke: revokePackageWindows,
    request: (input) => channel.request(input),
    preview: host.preview,
    async confirm(command, release) {
      const connection = channel.connection()
      if (!connection) return false
      const result = await dialog.showMessageBox(parent, packageConfirmation(connection, command, release))
      return result.response === 1
    },
  })
  return {
    run: manager.run,
    confirmWindow: manager.confirmWindow,
    async save(input: LocalPackage.Target & { digest: string }) {
      const before = await manager.run({ ...input, action: "list" })
      const selected = before.desktop.find((row) => row.selected.digest === input.digest)?.selected
      if (!selected) throw new Error("notFound")
      const result = await dialog.showSaveDialog(parent, {
        title: packageLabels().export,
        defaultPath: `${selected.id}-${selected.digest.slice(0, 12)}.ocdx`,
        filters: [{ name: "Omnixa", extensions: ["ocdx"] }],
      })
      if (result.canceled || !result.filePath) return false
      const after = await manager.run({ ...input, action: "list" })
      if (!after.desktop.some((row) => row.selected.digest === input.digest)) throw new Error("staleSelection")
      await writeFile(result.filePath, storage.export(after.location, input.digest), { flag: "wx" })
      return true
    },
  }
}
