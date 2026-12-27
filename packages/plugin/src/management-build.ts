import { readFileSync, statSync } from "node:fs"
import path from "node:path"
import { Schema } from "effect"
import { ManagementBuildTrust, readManagementPublicKey } from "@omnixa/plugin/management-identity"

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(ManagementBuildTrust), { onExcessProperty: "error" })

/** Build-time public input only; the resulting literal is embedded independently in each executable. */
export function readManagementBuildTrust(
  file: string | undefined,
  target: { readonly channel: string; readonly platform: string; readonly arch: string },
): ManagementBuildTrust | null {
  if (file === undefined) return null
  if (!path.isAbsolute(file)) throw new Error("Management build trust requires an absolute configuration path")
  const info = statSync(file)
  if (!info.isFile() || info.size > 64 * 1024) throw new Error("Invalid management build trust input")
  const decoded = decode(readFileSync(file, "utf8"))
  if (decoded._tag === "None" || decoded.value.keys.length === 0)
    throw new Error("Invalid management build trust configuration")
  const trust = decoded.value
  if (trust.isolated && (trust.channel !== "dev" || trust.arch !== "x64" || trust.platform !== "linux"))
    throw new Error("The isolated runtime candidate requires the controlled Linux x64 build")
  if (trust.channel !== target.channel || trust.platform !== target.platform || trust.arch !== target.arch)
    throw new Error("Management build trust does not match the compilation target")
  if (!trust.keys.every((entry) => readManagementPublicKey(entry.publicKey)))
    throw new Error("Invalid management build public key")
  return trust
}
