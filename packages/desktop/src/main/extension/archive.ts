import { ArchiveError, inspectArchive } from "@omnixa/plugin/package-archive"
import { ExtensionError } from "./error"
import { mainImportAllowed } from "./module"

export { archiveLimit } from "./manifest"

export async function readArchive(data: Uint8Array, mode: "preview" | "legacyInstall" = "preview") {
  return inspectArchive(data, mode, mainImportAllowed).catch((error: unknown) => {
    if (error instanceof ArchiveError) throw new ExtensionError(error.code, { message: error.message, cause: error })
    throw error
  })
}
