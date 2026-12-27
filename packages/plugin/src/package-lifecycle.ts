import { LocalPackage } from "@omnixa/schema/local-package"
import { Location } from "@omnixa/schema/location"
import { NonNegativeInt } from "@omnixa/schema/schema"
import { Schema } from "effect"
import { createHash, createHmac, timingSafeEqual } from "node:crypto"

// Only the private, mutually verified Desktop/service connection carries these frames. Archive
// bytes continue to use the existing LocalPackage request and never enter the control stream.
const short = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))
const identities = Schema.Struct({ directory: short, root: short, canonical: short })
const target = Location.PublicInfo
const operation = short
const confirmation = { operation, confirmed: Schema.Int, window: Schema.Int, port: Schema.Int }
const storageVersion = Schema.Struct({
  version: LocalPackage.Release.fields.version,
  digest: LocalPackage.Release.fields.digest,
})
const storageSource = { id: LocalPackage.Release.fields.id, ...storageVersion.fields }
export const StorageItem = Schema.Struct({ ...storageSource, destinations: Schema.Array(storageVersion) })
export type StorageItem = typeof StorageItem.Type
// The private preview omits storage keys, values and approval information. Only main receives a one-use ticket.
const storagePreview = Schema.Struct({
  ...storageSource,
  serverID: LocalPackage.ServerPackageState.fields.serverID,
  target,
  destination: Schema.optionalKey(storageVersion),
  importing: Schema.optionalKey(Schema.Literal(true)),
  keyCount: NonNegativeInt,
  totalBytes: NonNegativeInt,
  snapshotDigest: LocalPackage.Release.fields.digest,
})
export type StoragePreview = typeof storagePreview.Type
const storageSubject = { id: storageSource.id, digest: storageSource.digest }
const retained = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("purge"), ...storageSubject }),
  Schema.Struct({ kind: Schema.Literal("migrate"), ...storageSubject, toDigest: storageSource.digest }),
])
// IPC can request the native picker. Only main can supply the projection over the private lease.
export const StorageSubject = Schema.Union([
  retained,
  Schema.Struct({ kind: Schema.Literal("import"), ...storageSubject }),
])
export type StorageSubject = typeof StorageSubject.Type
export const StorageOutcome = Schema.Literals(["committed", "content_changed", "quota_exceeded", "failed"])
export const storagePartBytes = 4096
const LifecycleCommand = Schema.Union([
  Schema.Struct({ action: Schema.Literal("targets") }),
  Schema.Struct({ action: Schema.Literal("operation"), operation }),
  Schema.Struct({ action: Schema.Literal("inspect"), directory: target.fields.directory }),
  Schema.Struct({ action: Schema.Literal("storageList"), target, offset: NonNegativeInt }),
  Schema.Struct({
    action: Schema.Literal("storagePreview"),
    target,
    window: Schema.Int,
    port: Schema.Int,
    subject: retained,
  }),
  Schema.Struct({
    action: Schema.Literal("storageImport"),
    target,
    window: Schema.Int,
    port: Schema.Int,
    ...storageSubject,
    serverID: storagePreview.fields.serverID,
    key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
    bytes: NonNegativeInt,
    snapshotDigest: storageSource.digest,
  }),
  Schema.Struct({
    action: Schema.Literal("storagePart"),
    ticket: short,
    window: Schema.Int,
    port: Schema.Int,
    offset: NonNegativeInt,
    data: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(Math.ceil(storagePartBytes / 3) * 4)),
  }),
  Schema.Struct({ action: Schema.Literal("storageCommit"), ticket: short, ...confirmation }),
  Schema.Struct({ action: Schema.Literal("register"), target, identities, ...confirmation }),
  Schema.Struct({ action: Schema.Literal("withdraw"), target, registration: Schema.String, ...confirmation }),
  Schema.Struct({
    action: Schema.Literal("revoke"),
    target,
    id: LocalPackage.Command.fields.id,
    digest: LocalPackage.Command.fields.digest,
    before: LocalPackage.Selection,
    ...confirmation,
  }),
])
export type LifecycleCommand = typeof LifecycleCommand.Type
const LifecycleResult = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("targets"),
    targets: Schema.Array(
      Schema.Struct({
        target,
        active: Schema.Boolean,
        registration: Schema.String,
        identities: Schema.optionalKey(identities),
      }),
    ),
  }),
  Schema.Struct({ action: Schema.Literal("operation"), committed: Schema.Boolean }),
  Schema.Struct({ action: Schema.Literal("inspect"), target, identities }),
  Schema.Struct({ action: Schema.Literal("storageList"), items: Schema.Array(StorageItem), more: Schema.Boolean }),
  Schema.Struct({
    action: Schema.Literals(["storagePreview", "storageImport"]),
    preview: storagePreview,
    ticket: short,
  }),
  Schema.Struct({ action: Schema.Literal("storagePart"), offset: NonNegativeInt }),
  Schema.Struct({
    action: Schema.Literal("storageCommit"),
    operation,
    outcome: StorageOutcome,
  }),
  Schema.Struct({ action: Schema.Literals(["register", "withdraw", "revoke"]), operation }),
])
export type LifecycleResult = typeof LifecycleResult.Type
export type LifecycleSession = {
  readonly instance: string
  readonly leaseID: string
  readonly key: string
  readonly expiresAt: number
  readonly directories: readonly string[]
  readonly control: (command: LifecycleCommand) => Promise<LifecycleResult>
}
const envelope = { v: Schema.Literal(2), leaseID: short, id: short }
const Control = Schema.Union([
  Schema.Struct({ ...envelope, type: Schema.Literal("control"), command: LifecycleCommand }),
  Schema.Struct({ ...envelope, type: Schema.Literal("result"), result: LifecycleResult }),
  Schema.Struct({ ...envelope, type: Schema.Literal("refused") }),
])
export type LifecycleFrame = typeof Control.Type
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Control), { onExcessProperty: "error" })
export function decodeLifecycleFrame(line: string): LifecycleFrame | undefined {
  const value = decode(line)
  return value._tag === "Some" ? value.value : undefined
}

// Sender and receiver can have different object insertion order after HttpApi decoding. Encode
// the complete typed command in schema order, including provenance and every before-image field.
const encodeCommand = Schema.encodeSync(LocalPackage.Command)
const decodeCapabilities = Schema.decodeUnknownOption(Schema.fromJsonString(LocalPackage.Release.fields.capabilities))
function signature(key: string, leaseID: string, input: LocalPackage.Request, claims: string) {
  const source = input.source === undefined ? null : createHash("sha256").update(input.source).digest("hex")
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        "omnixa.package-lifecycle/1",
        leaseID,
        input.instance,
        input.directory,
        input.command ? encodeCommand(input.command) : null,
        source,
        claims,
      ]),
    )
    .digest()
}

export function lifecycleProof(
  key: string,
  leaseID: string,
  input: LocalPackage.Request,
  capabilities?: readonly string[],
) {
  const claims = capabilities === undefined ? "" : Buffer.from(JSON.stringify(capabilities)).toString("base64url")
  return claims + "." + signature(key, leaseID, input, claims).toString("hex")
}

export function verifyLifecycleProof(
  key: string,
  leaseID: string,
  input: LocalPackage.Request,
  proof: string | undefined,
): { readonly capabilities?: readonly string[] } | undefined {
  if (!proof || proof.length > 8192) return undefined
  const match = /^([a-zA-Z0-9_-]*)[.]([0-9a-f]{64})$/.exec(proof)
  if (!match || !timingSafeEqual(Buffer.from(match[2], "hex"), signature(key, leaseID, input, match[1])))
    return undefined
  if (!match[1]) return {}
  const decoded = decodeCapabilities(Buffer.from(match[1], "base64url").toString("utf8"))
  return decoded._tag === "Some" ? { capabilities: decoded.value } : undefined
}
