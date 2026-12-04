import { createHmac, timingSafeEqual } from "node:crypto"
import { Context, Schema } from "effect"
import { Composition } from "@omnixa/schema/composition"
import { Location } from "@omnixa/core/location"

/**
 * A managed adoption's confirmation, minted and verified only by the Server that previewed the plan.
 *
 * The client never constructs one: it carries the opaque token back unchanged. Because the Server signs the token
 * with a per-router ephemeral secret, a confirmation cannot be replayed into another Server or after a Server restart.
 * The signed payload also names the Location, composition digest, and digest of the complete frozen execution
 * snapshot, including asset revisions and captured tool definitions.
 */

/**
 * A per-router secret that signs adoption confirmations. It is not derived from the reusable HTTP password.
 */
export const Secret = Context.Reference<string | undefined>("@omnixa/AdoptionGrantSecret", {
  defaultValue: () => undefined,
})

const Payload = Schema.Struct({
  v: Schema.Literal(1),
  purpose: Schema.Literals(["custom", "coding-agent"]).pipe(Schema.optional),
  /** The Location the user previewed against. */
  directory: Schema.String,
  workspaceID: Schema.optional(Schema.String),
  /** Composition input digest from the preview. */
  planDigest: Composition.Digest,
  /** Hash of the complete frozen snapshot, independently checked at Start. */
  executionDigest: Composition.Digest,
  /** Expiry, in epoch milliseconds. A confirmation is for this adoption, not a standing authorization. */
  expires: Schema.Finite,
})

const key = (secret: string) => createHmac("sha256", secret).update("omnixa-adoption-v1").digest()

const sign = (secret: string, body: string) => createHmac("sha256", key(secret)).update(body).digest("base64url")

/** How long a preview's confirmation stays usable. Long enough to confirm, short enough not to become a grant. */
export const ADOPTION_GRANT_TTL_MS = 10 * 60_000

/** Mints the confirmation a preview hands to the client. */
export function issue(input: {
  secret: string
  location: Location.Ref
  planDigest: Composition.Digest
  executionDigest: Composition.Digest
  purpose?: "custom" | "coding-agent"
  now?: number
}): Composition.AdoptionGrant {
  const payload = Schema.encodeSync(Schema.fromJsonString(Payload))({
    v: 1,
    purpose: input.purpose ?? "custom",
    directory: input.location.directory,
    ...(input.location.workspaceID === undefined ? {} : { workspaceID: input.location.workspaceID }),
    planDigest: input.planDigest,
    executionDigest: input.executionDigest,
    expires: (input.now ?? Date.now()) + ADOPTION_GRANT_TTL_MS,
  })

  return new Composition.AdoptionGrant({
    token: Buffer.from(payload).toString("base64url") + "." + sign(input.secret, payload),
  })
}

/**
 * Verifies a carried confirmation against this Server, this target, and the plan this Start would adopt. Returns the
 * reason it is unusable, or `undefined` when it is valid.
 */
export function verify(input: {
  secret: string
  token: string
  location: Location.Ref
  planDigest: Composition.Digest
  executionDigest: Composition.Digest
  purpose?: "custom" | "coding-agent"
  now?: number
}):
  | "adoption_grant_invalid"
  | "adoption_grant_expired"
  | "adoption_target_mismatch"
  | "adoption_plan_mismatch"
  | "adoption_execution_mismatch"
  | undefined {
  const [encoded, signature] = input.token.split(".")

  if (!encoded || !signature) return "adoption_grant_invalid"

  const body = Buffer.from(encoded, "base64url").toString()
  const expected = Buffer.from(sign(input.secret, body))
  const actual = Buffer.from(signature)

  // A token this Server did not sign is not a confirmation, whatever it claims.
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return "adoption_grant_invalid"

  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Payload))(body)

  if (decoded._tag === "None") return "adoption_grant_invalid"

  const payload = decoded.value

  if (payload.expires <= (input.now ?? Date.now())) return "adoption_grant_expired"
  if ((payload.purpose ?? "custom") !== (input.purpose ?? "custom")) return "adoption_grant_invalid"
  if (payload.directory !== input.location.directory || payload.workspaceID !== input.location.workspaceID)
    return "adoption_target_mismatch"
  if (payload.planDigest !== input.planDigest) return "adoption_plan_mismatch"
  if (payload.executionDigest !== input.executionDigest) return "adoption_execution_mismatch"

  return undefined
}

export * as AdoptionGrant from "./adoption-grant"
