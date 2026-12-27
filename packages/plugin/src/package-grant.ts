import type { LocalPackage } from "@omnixa/schema/local-package"
import { Location } from "@omnixa/schema/location"
import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { Option, Schema } from "effect"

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

/** Header carrying the per-call management execution authorization. Never a substitute for ordinary login. */
export const MANAGEMENT_EXECUTION_HEADER = "x-omnixa-management-execution"

export type ManagementMethodPolicy = {
  readonly packageID: string
  readonly digest: string
  readonly rpcID: string
  readonly methods: readonly string[]
  readonly writes?: readonly string[]
}

/** Only build-reviewed methods qualify. A second matching policy or conflicting classification denies both. */
export function managementMethod(
  policy: readonly ManagementMethodPolicy[],
  call: Pick<ManagementExecutionClaims, "packageID" | "digest" | "rpcID" | "method">,
) {
  const matches = policy.filter(
    (item) => item.packageID === call.packageID && item.digest === call.digest && item.rpcID === call.rpcID,
  )
  if (matches.length !== 1) return undefined
  const read = matches[0].methods.includes(call.method)
  const write = matches[0].writes?.includes(call.method) === true
  if (read === write) return undefined
  return read ? "read" : "write"
}

/**
 * Exact scope of one management RPC dispatch. Bound to the current Desktop main process lease, mount,
 * target, backend identity, registration snapshot and method. Never reused across calls.
 */
const ExecutionClaims = Schema.Struct({
  v: Schema.Literal(1),
  instance: Schema.String,
  leaseID: Schema.String,
  windowID: Schema.Number,
  mountID: Schema.String,
  epoch: Schema.Number,
  serverAttempt: Schema.Number,
  directory: Schema.String,
  packageID: Schema.String,
  digest: Schema.String,
  pluginID: Schema.String,
  activationGeneration: Schema.String,
  registrationID: Schema.String,
  rpcID: Schema.String,
  method: Schema.String,
  nonce: Schema.String,
  expiresAt: Schema.Number,
})
export type ManagementExecutionClaims = typeof ExecutionClaims.Type
const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
const identifier = Schema.String.check(Schema.isMinLength(1))
const WriteClaims = Schema.Struct({
  ...ExecutionClaims.fields,
  v: Schema.Literal(2),
  windowID: positive,
  mountID: identifier,
  epoch: positive,
  serverAttempt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  nonce: identifier,
  expiresAt: positive,
  extensionID: identifier,
  contentDigest: digest,
  revision: positive,
  project: Location.PublicInfo.fields.project,
  inputDigest: digest,
  confirmedAt: positive,
})
export type ManagementWriteClaims = typeof WriteClaims.Type

const decodeExecution = Schema.decodeUnknownOption(Schema.fromJsonString(ExecutionClaims))
const decodeWrite = Schema.decodeUnknownOption(Schema.fromJsonString(WriteClaims), { onExcessProperty: "error" })
const executionDomain = "management-execution\n"
const writeDomain = "management-write-v2\n"
export const MANAGEMENT_WRITE_TTL_MS = 30_000

/** Bound to the same JSON value sent over HTTP. An omitted input is distinct from an explicit null. */
export function managementInputDigest(input: unknown) {
  try {
    return createHash("sha256").update(JSON.stringify({ input })).digest("hex")
  } catch {
    return undefined
  }
}

function sign(key: string, domain: string, claims: ManagementExecutionClaims | ManagementWriteClaims) {
  const encoded = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url")
  const signature = createHmac("sha256", key)
    .update(domain + encoded)
    .digest("hex")
  return encoded + "." + signature
}

export function managementExecutionToken(key: string, claims: ManagementExecutionClaims) {
  return sign(key, executionDomain, claims)
}

export function managementWriteToken(key: string, claims: ManagementWriteClaims) {
  return "w2." + sign(key, writeDomain, claims)
}

/** Never decode an unauthenticated frame. */
function authenticated(key: string, domain: string, token: string | undefined) {
  if (!token) return undefined
  const separator = token.indexOf(".")
  if (separator <= 0 || separator !== token.length - 65) return undefined
  const encoded = token.slice(0, separator)
  const signature = token.slice(separator + 1)
  if (!/^[0-9a-f]{64}$/.test(signature)) return undefined
  const expected = createHmac("sha256", key)
    .update(domain + encoded)
    .digest()
  if (!timingSafeEqual(Buffer.from(signature, "hex"), expected)) return undefined
  return Buffer.from(encoded, "base64url").toString("utf8")
}

export function verifyManagementExecutionToken(key: string, token: string | undefined) {
  const json = authenticated(key, executionDomain, token)
  return json ? Option.getOrUndefined(decodeExecution(json)) : undefined
}

export function verifyManagementWriteToken(key: string, token: string | undefined) {
  if (!token?.startsWith("w2.")) return undefined
  const json = authenticated(key, writeDomain, token.slice(3))
  return json ? Option.getOrUndefined(decodeWrite(json)) : undefined
}
