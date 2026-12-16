import { Schema } from "effect"
import { GuiExtension } from "@omnixa/schema/gui-extension"

// Preserve the existing native facade while sharing its exact wire schema with the renderer bridge.
export { archiveLimit, Manifest } from "@omnixa/schema/gui-extension"

export const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.Manifest))
