import type { ManagementBuildTrust } from "@omnixa/plugin/management-identity"
import { readdirSync, statSync } from "node:fs"
import path from "node:path"

declare const OMNIXA_MANAGEMENT_BUILD_TRUST: ManagementBuildTrust | null

// Only the compiler supplies this value. Runtime environment and peer messages cannot add trust.
export const managementBuildTrust =
  typeof OMNIXA_MANAGEMENT_BUILD_TRUST === "undefined" ? null : OMNIXA_MANAGEMENT_BUILD_TRUST

/** Admission is for a particular connected main process, not for a manifest supplied by that peer. */
export async function admitPackagedDesktop(
  peer: {
    readonly executable: string
    readonly userData: string
    readonly pid: number
    readonly argv: readonly string[]
  },
  reject: (reason: string) => false,
) {
  const trust = managementBuildTrust
  if (!trust || trust.platform !== process.platform || trust.arch !== process.arch) return reject("untrusted_build")
  const name = trust.channel === "prod" ? "ai.omnixa.desktop" : "ai.omnixa.desktop." + trust.channel
  if (path.basename(peer.userData) !== name || path.basename(peer.executable) !== name)
    return reject("application_mismatch")
  // Electron can coalesce Linux /proc/cmdline into one string. The path may itself contain spaces.
  const first = peer.argv[0]
  const flags =
    first === peer.executable
      ? peer.argv.slice(1)
      : peer.argv.length === 1 && first.startsWith(peer.executable + " ")
        ? first.slice(peer.executable.length + 1).split(" ")
        : undefined
  if (!flags?.every((arg) => ["--disable-gpu", "--disable-dev-shm-usage", "--ozone-platform=x11"].includes(arg)))
    return reject("unsupported_launch")
  const { verifyManagementArtifact, verifyManagementCli, sameManagementFile } = await import(
    "@omnixa/plugin/management-artifact"
  )
  const result = await verifyManagementArtifact({ directory: path.dirname(peer.executable), trust })
  if (!result.ok) return reject(result.reason)
  const desktop = result.files.find((file) => file.role === "desktop" && file.path === name)
  const app = result.files.find((file) => file.role === "app" && file.path === "resources/app.asar")
  const cli = result.files.find((file) => file.role === "cli" && file.path === "resources/omnixa-cli")
  if (!desktop || !app || !cli) return reject("invalid_layout")
  if (!(await verifyManagementCli({ pid: process.pid }, cli))) return reject("cli_mismatch")
  const proc = "/proc/" + peer.pid
  // Electron holds the loaded ASAR archive open. A new file at that path is not the loaded archive.
  if (!result.unchanged()) return reject("changed_build")
  if (!sameManagementFile(desktop.stat, statSync(proc + "/exe"))) return reject("desktop_mismatch")
  return (
    readdirSync(proc + "/fd").some((fd) => {
      try {
        return sameManagementFile(app.stat, statSync(proc + "/fd/" + fd))
      } catch {
        return false
      }
    }) || reject("archive_not_open")
  )
}
