import { createPublicKey, verify } from "node:crypto"
import { Schema } from "effect"

export const MANAGEMENT_BUILD_MAX_IDENTITY_BYTES = 256 * 1024
export const MANAGEMENT_BUILD_MAX_PAYLOAD_BYTES = 128 * 1024

const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max))
const identifier = text(256).check(
  Schema.makeFilter<string>((value) => value.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(value)),
)
const channel = Schema.Literals(["dev", "beta", "prod"])
const arch = Schema.Literals(["x64", "arm64"])
const operations = Schema.Array(identifier).check(Schema.isMaxLength(128))
const isolationPolicy = Schema.Struct({
  packages: Schema.Array(
    Schema.Struct({
      packageID: identifier,
      digest: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
      rpcID: identifier,
      methods: operations,
      writes: operations,
      route: Schema.optionalKey(
        Schema.Struct({
          origin: Schema.String.check(
            Schema.makeFilter<string>((value) => {
              if (!URL.canParse(value)) return false
              const url = new URL(value)
              return url.origin === value && url.protocol === "http:" && url.hostname === "127.0.0.1" && !!url.port
            }),
          ),
          providerID: identifier,
          integrationID: identifier,
          /** Disposable loopback proof for the controlled dev build. There is no embedded account secret. */
          proof: Schema.optionalKey(Schema.Literal("ephemeral-ed25519")),
          /** Named host services that an authorized management method may invoke. */
          operations: Schema.Array(Schema.Struct({ method: identifier, allow: operations })),
        }),
      ),
    }),
  ).check(Schema.isMaxLength(64)),
}).check(
  Schema.makeFilter((policy) => {
    const identities = policy.packages.map((item) => JSON.stringify([item.packageID, item.digest]))
    return (
      new Set(identities).size === identities.length &&
      policy.packages.every((item) => {
        const all = [...item.methods, ...item.writes]
        return (
          new Set(all).size === all.length &&
          (!item.route || item.route.operations.every((op) => item.writes.includes(op.method)))
        )
      })
    )
  }),
)
export type IsolatedPolicy = typeof isolationPolicy.Type
const relativePath = text(4096).check(
  Schema.makeFilter<string>(
    (value) =>
      !/[\\\u0000-\u001f\u007f]/.test(value) &&
      !/^[A-Za-z]:/.test(value) &&
      value.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
    { message: "Expected a relative POSIX path without traversal or empty segments" },
  ),
)
const file = Schema.Struct({
  role: Schema.Literals(["desktop", "app", "cli", "runtime"]),
  path: relativePath,
  size: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
})

/** Final packaged bytes. Untrusted decoders must pass `onExcessProperty: "error"`, as the verifier does. */
export const ManagementBuildManifest = Schema.Struct({
  schema: Schema.Literal("omnixa.management-build/1"),
  buildID: identifier,
  channel,
  platform: Schema.Literal("linux"),
  arch,
  files: Schema.Array(file).check(
    Schema.isMinLength(3),
    Schema.isMaxLength(256),
    Schema.makeFilter<readonly (typeof file.Type)[]>(
      (files) =>
        new Set(files.map((entry) => entry.path)).size === files.length &&
        ["desktop", "app", "cli"].every((role) => files.filter((entry) => entry.role === role).length === 1),
      { message: "Expected unique paths and exactly one desktop, app, and CLI artifact" },
    ),
  ),
})
export type ManagementBuildManifest = typeof ManagementBuildManifest.Type

/** Local trust only. Strict decoding and peer signature verification belong to separate boundaries. */
export const ManagementBuildTrust = Schema.Struct({
  buildID: identifier,
  channel,
  platform: Schema.Literal("linux"),
  arch,
  isolated: Schema.optionalKey(isolationPolicy),
  keys: Schema.Array(Schema.Struct({ id: identifier, publicKey: text(4096) })).check(
    Schema.isMaxLength(16),
    Schema.makeFilter<readonly { readonly id: string }[]>(
      (keys) => new Set(keys.map((key) => key.id)).size === keys.length,
      { message: "Expected unique trust key IDs" },
    ),
  ),
})
export type ManagementBuildTrust = typeof ManagementBuildTrust.Type

const envelope = Schema.Struct({
  schema: Schema.Literal("omnixa.management-build-envelope/1"),
  keyID: identifier,
  payload: text(MANAGEMENT_BUILD_MAX_IDENTITY_BYTES),
  signature: Schema.String.check(Schema.isMaxLength(128)),
})
const strict = { onExcessProperty: "error" } as const
const decodeEnvelope = Schema.decodeUnknownOption(Schema.fromJsonString(envelope), strict)
const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(ManagementBuildManifest), strict)
const decodeTrust = Schema.decodeUnknownOption(ManagementBuildTrust, strict)

/** Verifies the original payload bytes. Filesystem contents and running-process ownership are separate checks. */
export function verifyManagementBuildIdentity(
  identity: string,
  trust: ManagementBuildTrust,
):
  | { readonly ok: true; readonly manifest: ManagementBuildManifest }
  | {
      readonly ok: false
      readonly reason:
        | "identity_too_large"
        | "invalid_trust"
        | "empty_trust"
        | "invalid_envelope"
        | "payload_too_large"
        | "unknown_key"
        | "invalid_key"
        | "invalid_signature"
        | "invalid_manifest"
        | "build_mismatch"
        | "channel_mismatch"
        | "arch_mismatch"
    } {
  if (Buffer.byteLength(identity, "utf8") > MANAGEMENT_BUILD_MAX_IDENTITY_BYTES)
    return { ok: false, reason: "identity_too_large" }
  const policy = decodeTrust(trust)
  if (policy._tag === "None") return { ok: false, reason: "invalid_trust" }
  if (policy.value.keys.length === 0) return { ok: false, reason: "empty_trust" }
  const decoded = decodeEnvelope(identity)
  if (decoded._tag === "None") return { ok: false, reason: "invalid_envelope" }
  if (Buffer.byteLength(decoded.value.payload, "utf8") > MANAGEMENT_BUILD_MAX_PAYLOAD_BYTES)
    return { ok: false, reason: "payload_too_large" }
  const trusted = policy.value.keys.find((key) => key.id === decoded.value.keyID)
  if (!trusted) return { ok: false, reason: "unknown_key" }
  const key = readManagementPublicKey(trusted.publicKey)
  if (!key) return { ok: false, reason: "invalid_key" }
  if (!/^[A-Za-z0-9_-]{86}$/.test(decoded.value.signature)) return { ok: false, reason: "invalid_signature" }
  const signature = Buffer.from(decoded.value.signature, "base64url")
  if (signature.byteLength !== 64 || signature.toString("base64url") !== decoded.value.signature)
    return { ok: false, reason: "invalid_signature" }
  try {
    if (!verify(null, Buffer.from(decoded.value.payload, "utf8"), key, signature))
      return { ok: false, reason: "invalid_signature" }
  } catch {
    return { ok: false, reason: "invalid_signature" }
  }
  const manifest = decodeManifest(decoded.value.payload)
  if (manifest._tag === "None") return { ok: false, reason: "invalid_manifest" }
  if (manifest.value.buildID !== policy.value.buildID) return { ok: false, reason: "build_mismatch" }
  if (manifest.value.channel !== policy.value.channel) return { ok: false, reason: "channel_mismatch" }
  if (manifest.value.arch !== policy.value.arch) return { ok: false, reason: "arch_mismatch" }
  return { ok: true, manifest: manifest.value }
}

export function readManagementPublicKey(pem: string) {
  if (!/^-----BEGIN PUBLIC KEY-----\r?\n(?:[A-Za-z0-9+/]+={0,2}\r?\n)+-----END PUBLIC KEY-----(?:\r?\n)?$/.test(pem))
    return undefined
  try {
    const key = createPublicKey({ key: pem, format: "pem", type: "spki" })
    return key.type === "public" && key.asymmetricKeyType === "ed25519" ? key : undefined
  } catch {
    return undefined
  }
}
