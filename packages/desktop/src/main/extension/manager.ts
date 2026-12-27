import { createHash, randomUUID } from "node:crypto"
import { and, eq, isNotNull } from "drizzle-orm"
import { Option, Predicate } from "effect"
import type { GuiExtension } from "@omnixa/schema/gui-extension"
import type { Definition } from "@omnixa/gui-extensions/sdk/main"
import { extensionEnabled } from "@omnixa/gui-extensions/sdk/bridge"
import type { ExtensionInstalled } from "../../shared/ipc-rpc/extensions"
import type { Database } from "../storage/database"
import { extension, extensionFile } from "../storage/schema"
import { ExtensionError } from "./error"
import { archiveLimit, decodeManifest } from "./manifest"
import { evaluateMain } from "./module"
import { readEnableState } from "./enable-state"

export const PACKAGED_EXTENSION_BLOCKED = "Third-party extensions are blocked in packaged builds."

/**
 * Enable state and installed archives, committed together in the desktop database. Archive installs are groundwork for
 * `.ocdx` extensions: an installed archive runs its main entry only, the renderer loads built-ins until that format
 * ships renderer bundles, and packaged builds refuse the manager until installs have a trust model.
 */
export function createManager(
  db: Database,
  reserved: (id: string) => boolean,
  definitions: readonly Definition[],
  options?: { readonly packaged?: boolean; readonly version?: string },
) {
  const installed = () =>
    db
      .select()
      .from(extension)
      .where(isNotNull(extension.manifest))
      .all()
      .map((item) => ({
        id: item.id,
        enabled: item.enabled,
        revision: item.revision ?? undefined,
        manifest: Option.getOrUndefined(decodeManifest(item.manifest)),
      }))

  const file = (id: string, path: string) =>
    db
      .select({ data: extensionFile.data })
      .from(extensionFile)
      .where(and(eq(extensionFile.extension_id, id), eq(extensionFile.path, path)))
      .get()?.data

  const packaged = options?.packaged === true

  return {
    /** Every installed archive. A manifest that no longer decodes is reported, not dropped. */
    installed,
    listInstalled(failure: (id: string) => string | undefined): ExtensionInstalled[] {
      return installed().map((item) => {
        const error =
          failure(item.id) ??
          (!item.manifest ? "invalidManifest" : packaged && item.enabled ? PACKAGED_EXTENSION_BLOCKED : undefined)
        return {
          id: item.id,
          name: item.manifest?.name ?? item.id,
          version: item.manifest?.version ?? "",
          builtin: false,
          enabled: item.enabled,
          ...(item.revision === undefined ? {} : { revision: item.revision }),
          ...(error === undefined ? {} : { error }),
        }
      })
    },
    loadMain(id: string) {
      const item = installed().find((candidate) => candidate.id === id)
      if (!item) return undefined
      if (packaged)
        return () => Promise.reject(new ExtensionError("unavailable", { message: PACKAGED_EXTENSION_BLOCKED }))
      const manifest = item.manifest
      const entry = manifest?.main
      if (!manifest || !entry) return undefined
      return () => {
        const source = file(id, entry)
        if (!source) return Promise.reject(new ExtensionError("invalidManifest"))
        return evaluateMain(source.toString("utf8"), manifest.imports.main ?? [])
      }
    },
    source(id: string) {
      if (packaged) throw new ExtensionError("unavailable", { message: PACKAGED_EXTENSION_BLOCKED })
      const manifest = installed().find((item) => item.id === id)?.manifest
      if (!manifest) throw new ExtensionError("notFound")
      const bytes = file(id, manifest.renderer)
      if (!bytes) throw new ExtensionError("notFound")
      return bytes.toString("utf8")
    },
    /** The current id wins, then declared legacy ids newest first; no setting means enabled. */
    enabled(id: string) {
      return extensionEnabled(
        definitions.find((definition) => definition.id === id) ?? { id },
        readEnableState(db.$client),
      )
    },
    setEnabled(id: string, enabled: boolean) {
      db.insert(extension).values({ id, enabled }).onConflictDoUpdate({ target: extension.id, set: { enabled } }).run()
    },
    /** A new revision tells renderers to reload the extension's code and assets. */
    bump(id: string) {
      db.update(extension).set({ revision: randomUUID() }).where(eq(extension.id, id)).run()
    },
    file,
    /** A read-only local-file preview. It neither registers an installation nor evaluates either entrypoint. */
    async preview(source: Uint8Array): Promise<GuiExtension.Preview> {
      if (source.byteLength > archiveLimit) throw new ExtensionError("tooLarge")
      // Snapshot caller-owned bytes before the lazy parser import yields to another event-loop task.
      const bytes = new Uint8Array(source)
      const { readArchive } = await import("./archive")
      const archive = await readArchive(bytes)
      if (reserved(archive.manifest.id)) throw new ExtensionError("reserved")
      const manifest = archive.manifest
      const previous = installed().find((item) => item.id === manifest.id)
      if (manifest.schema === "omnixa.local-package/1" && manifest.hostVersion !== options?.version)
        archive.issues.push("hostMismatch")
      if (previous && !previous.manifest) archive.issues.push("unknownInstallation")
      if (previous?.manifest?.version === manifest.version) {
        // Old rows have no ZIP digest. Compare the complete stored file set, including manifest.json.
        const stored = db.select().from(extensionFile).where(eq(extensionFile.extension_id, manifest.id)).all()
        const files = new Map(stored.map((file) => [file.path, file.data]))
        const required = ["manifest.json", previous.manifest.renderer, previous.manifest.main, previous.manifest.style]
        if (required.some((path) => path && !files.has(path))) archive.issues.push("unknownInstallation")
        else if (
          files.size !== archive.files.length ||
          archive.files.some((file) => !files.get(file.path)?.equals(file.data))
        )
          archive.issues.push("versionConflict")
      }
      return {
        manifest,
        origin: { kind: "archive" },
        installedVersion: previous?.manifest?.version,
        unclassified: archive.unclassified,
        issues: archive.issues,
        contentDigest: archive.contentDigest,
        files: archive.files.map((file) => ({
          path: file.path,
          byteLength: file.data.byteLength,
          digest: createHash("sha256").update(file.data).digest("hex"),
        })),
      }
    },
    async install(source: Uint8Array | string) {
      const { readArchive } = await import("./archive")
      const archive = await readArchive(Predicate.isString(source) ? await download(source) : source, "legacyInstall")
      // The existing development installer auto-enables GUI archives. It must never consume managed packages.
      if (archive.manifest.schema !== "omnixa.gui-extension/1") throw new ExtensionError("invalidManifest")
      const id = archive.manifest.id

      if (reserved(id)) throw new ExtensionError("reserved")

      const values = { enabled: true, manifest: JSON.stringify(archive.manifest), revision: randomUUID() }
      db.transaction((tx) => {
        tx.delete(extensionFile).where(eq(extensionFile.extension_id, id)).run()
        tx.insert(extension)
          .values({ id, ...values })
          .onConflictDoUpdate({ target: extension.id, set: values })
          .run()
        archive.files.forEach((file) =>
          tx.insert(extensionFile).values({ extension_id: id, path: file.path, data: file.data }).run(),
        )
      })

      return archive.manifest
    },
    remove(id: string) {
      db.transaction((tx) => {
        tx.delete(extensionFile).where(eq(extensionFile.extension_id, id)).run()
        tx.delete(extension).where(eq(extension.id, id)).run()
      })
    },
  }
}

async function download(url: string) {
  const { archiveLimit } = await import("./archive")

  if (!URL.canParse(url) || !["http:", "https:"].includes(new URL(url).protocol)) throw new ExtensionError("url")

  const { net } = await import("electron")

  const response = await net.fetch(url).catch((error) => {
    throw new ExtensionError("download", { cause: error })
  })

  if (!response.ok || !response.body) throw new ExtensionError("download", { message: String(response.status) })

  if (Number(response.headers.get("content-length")) > archiveLimit) {
    await response.body.cancel()

    throw new ExtensionError("tooLarge")
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []

  const pump = async (size: number): Promise<number> => {
    const next = await reader.read()

    if (next.done) return size

    if (size + next.value.byteLength > archiveLimit) {
      await reader.cancel()

      throw new ExtensionError("tooLarge")
    }

    chunks.push(next.value)

    return pump(size + next.value.byteLength)
  }

  await pump(0)

  return Buffer.concat(chunks)
}
