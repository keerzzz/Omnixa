import type { ManagementBuildTrust } from "@omnixa/plugin/management-identity"
import { createRequire } from "node:module"
import path from "node:path"
import type fs from "original-fs"

declare const OMNIXA_MANAGEMENT_BUILD_TRUST: ManagementBuildTrust | null

// Only main receives the build literal; renderer and environment input cannot add trust roots.
export const managementBuildTrust =
  typeof OMNIXA_MANAGEMENT_BUILD_TRUST === "undefined" ? null : OMNIXA_MANAGEMENT_BUILD_TRUST

/** Never use Electron's virtual ASAR directory in place of its signed, raw bytes. */
export async function packagedManagementIdentity() {
  const trust = managementBuildTrust

  if (!trust) return undefined

  if (trust.platform !== process.platform || trust.arch !== process.arch)
    throw new Error("Unsupported management build")
  const native: typeof fs = createRequire(import.meta.url)("original-fs")
  const { verifyManagementArtifact, sameManagementFile } = await import("@omnixa/plugin/management-artifact")

  const result = await verifyManagementArtifact({
    directory: path.dirname(process.resourcesPath),
    trust,
    raw: { open: native.promises.open, statSync: native.statSync },
  })

  if (!result.ok) throw new Error("Invalid management build: " + result.reason)
  const desktop = result.files.find((file) => file.role === "desktop" && file.absolutePath === process.execPath)
  const cli = result.files.find((file) => file.role === "cli" && file.path === "resources/omnixa-cli")

  if (
    !desktop ||
    !cli ||
    !sameManagementFile(desktop.stat, native.statSync("/proc/self/exe")) ||
    !result.files.some((file) => file.role === "app" && file.path === "resources/app.asar") ||
    !result.files.some((file) => file.path === "resources/omnixa-cli.version" && file.size > 0)
  )
    throw new Error("Unexpected management artifact layout")

  return { cli, unchanged: result.unchanged }
}
