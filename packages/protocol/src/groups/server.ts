import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { LocalPackage } from "@omnixa/schema/local-package"
import { InvalidRequestError, UnauthorizedError } from "../errors.js"

export const ServerInfo = Schema.Struct({
  version: Schema.String,
  // 0 means the runtime has no OS process identity (e.g. workerd).
  pid: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  urls: Schema.Array(Schema.String),
  paths: Schema.Struct({
    tmp: Schema.String,
  }),
  // Optional at every level so clients still decode servers that predate a capability.
  capabilities: Schema.optional(
    Schema.Struct({
      persistentPty: Schema.optional(Schema.Boolean),
    }),
  ),
}).annotate({ identifier: "ServerInfo" })
export type ServerInfo = typeof ServerInfo.Type

export const PairingCode = Schema.Struct({
  code: Schema.String,
  expires_in: Schema.Int,
}).annotate({ identifier: "PairingCode" })
export type PairingCode = typeof PairingCode.Type

export const PairingSession = Schema.Struct({
  token: Schema.String,
}).annotate({ identifier: "PairingSession" })
export type PairingSession = typeof PairingSession.Type

const PAIRING_CONNECT_PATH = /^\/auth\/connect\/[^/]+$/
const LOCAL_PACKAGE_BINDING_PATH = "/api/local-package-binding"

// Authorization middleware skips credential checks for pairing links; the connect handler consumes the code instead.
export function isPairingConnectURL(url: URL) {
  return PAIRING_CONNECT_PATH.test(url.pathname)
}

// The read-only binding query uses its own management read proof, independent of ordinary login.
export function isLocalPackageBindingURL(url: URL) {
  return url.pathname === LOCAL_PACKAGE_BINDING_PATH
}

export const ServerGroup = HttpApiGroup.make("server.server")
  .add(
    HttpApiEndpoint.get("server.info", "/api/info", {
      success: ServerInfo,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "server.info",
        summary: "Get server info",
        description: "Return the server identity, connection URLs, paths, and readiness status.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("server.localPackage", "/api/local-package", {
      payload: LocalPackage.Request,
      success: LocalPackage.Inventory,
      error: [InvalidRequestError, UnauthorizedError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "server.localPackage",
        summary: "Inspect or manage a selected local document package",
        description:
          "Requires an independent, current desktop management grant and an explicit local directory. Ordinary server authentication does not issue a grant.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("server.localPackageBinding", "/api/local-package-binding", {
      payload: LocalPackage.BindingRequest,
      success: LocalPackage.Inventory,
      error: [InvalidRequestError, UnauthorizedError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "server.localPackageBinding",
        summary: "Read the active local package backend binding",
        description:
          "Requires an independent management read proof and an explicit local directory. Returns the selected packages and active server package activation snapshots without ordinary login.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("server.pair", "/api/pair", {
      success: PairingCode,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "server.pair",
        summary: "Create pairing code",
        description: "Create a short-lived, single-use code for a /auth/connect/:code pairing link.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("server.connect", "/auth/connect/:code", {
      params: { code: Schema.String },
      success: PairingSession,
      error: UnauthorizedError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "server.connect",
        summary: "Redeem pairing code",
        description:
          "Redeem a pairing code. Browsers receive a session cookie and a redirect to the web app; requests that accept JSON receive a session token to use as the password.",
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "server" }))
