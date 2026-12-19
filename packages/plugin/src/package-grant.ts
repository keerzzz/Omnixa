import type { LocalPackage } from "@omnixa/schema/local-package"
import { createHmac } from "node:crypto"

/** Only the two process owners receive the key. Sign the exact action, content identity and selected Location. */
export function packageProof(key: string, request: LocalPackage.Request) {
  const command = request.command
  const location = command?.location
  const project = location?.project
  const before = command?.before
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        request.instance,
        request.directory,
        command?.operation,
        command?.confirmed,
        command?.window,
        command?.port,
        command?.action,
        command?.id,
        command?.version,
        command?.digest,
        location?.directory,
        project?.id,
        project?.directory,
        project?.canonical,
        before?.selected.digest,
        before?.enabled,
        before?.candidate?.digest,
        before?.recovery?.digest,
      ]),
    )
    .digest("hex")
}

/** Independent read-only management binding proof. Never derived from ordinary login or the write grant. */
export function managementReadProof(key: string, request: LocalPackage.BindingRequest) {
  return createHmac("sha256", key)
    .update(JSON.stringify(["management-read", request.instance, request.directory]))
    .digest("hex")
}
