import { Schema } from "effect"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import { ExtensionError } from "./error"

// Preserve the existing native facade while sharing its exact wire schema with the renderer bridge.
export { archiveLimit, Manifest } from "@omnixa/schema/gui-extension"

export const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.Manifest))

/** Archive paths are relative, slash-separated, and never climb out of the archive. */
export function archivePath(value: string) {
  if (
    !value ||
    value.includes("\\") ||
    value.includes(":") ||
    /[\u0000-\u001f]/.test(value) ||
    value.startsWith("/") ||
    value.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new ExtensionError("invalidPath")

  return value
}
