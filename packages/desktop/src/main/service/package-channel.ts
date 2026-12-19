import { Schema } from "effect"
import { isDeepStrictEqual } from "node:util"
import { Omnixa } from "@omnixa/client"
import { packageProof } from "@omnixa/plugin/package-grant"
import { LocalPackage } from "@omnixa/schema/local-package"
import { PackageRefusal } from "../extension/local-package"
import { SidecarCredentials } from "./sidecar-credentials"

const secret = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{43}$/))
const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    ...LocalPackage.Connection.fields,
    key: secret,
    password: secret,
    managementRead: Schema.optional(
      Schema.Struct({
        instance: Schema.String,
        key: secret,
        directories: Schema.Array(Schema.String),
      }),
    ),
  }),
)
const inventory = Schema.decodeUnknownSync(LocalPackage.Inventory)

function normalizeDigests(value?: string | readonly string[]) {
  if (value === undefined) return []
  const items = typeof value === "string" ? [value] : [...value]
  return [...new Set(items)].sort()
}

/** The private descriptor and the ordinary HTTP password never cross the renderer bridge. */
export function openPackageChannel(
  input: unknown,
  directories: readonly string[],
  transport: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = fetch,
  approved?: string | readonly string[],
) {
  const grant = decode(input)
  const url = new URL(grant.server)
  const expectedDigests = normalizeDigests(approved)
  const remoteDigests = normalizeDigests(grant.approvedDigests ?? grant.approvedDigest)
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.port === "0" ||
    url.origin !== grant.server ||
    !isDeepStrictEqual(remoteDigests, expectedDigests) ||
    !isDeepStrictEqual(grant.directories, directories)
  )
    throw new Error("wrongTarget")
  if (
    grant.managementRead &&
    (grant.managementRead.instance !== grant.instance ||
      !isDeepStrictEqual(grant.managementRead.directories, directories))
  )
    throw new Error("wrongTarget")
  const sidecar = {
    url: grant.server,
    password: grant.password,
    ...(grant.managementRead
      ? {
          managementRead: {
            instance: grant.managementRead.instance,
            key: grant.managementRead.key,
            directories: [...grant.managementRead.directories],
          },
        }
      : {}),
  }
  const authorization = SidecarCredentials.authorization(sidecar, grant.server)
  if (!authorization) throw new Error("unavailable")
  const client = Omnixa.make({
    baseUrl: grant.server,
    headers: { authorization },
    fetch: Object.assign(
      (input: RequestInfo | URL, options?: RequestInit) => transport(input, { ...options, redirect: "error" }),
      { preconnect: () => {} },
    ),
  })
  const controller = new AbortController()
  const close = () => {
    SidecarCredentials.clear(sidecar)
    controller.abort()
  }
  return {
    sidecar,
    close,
    signal: controller.signal,
    connection: () =>
      controller.signal.aborted
        ? undefined
        : {
            server: grant.server,
            instance: grant.instance,
            directories,
            ...(expectedDigests.length === 1 && { approvedDigest: expectedDigests[0] }),
            ...(Array.isArray(approved) && expectedDigests.length > 0 && { approvedDigests: expectedDigests }),
          },
    async request(input: LocalPackage.Request) {
      if (controller.signal.aborted || input.instance !== grant.instance || !directories.includes(input.directory))
        throw new Error("connectionChanged")
      return client.server
        .localPackage(input, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
          headers: { "x-omnixa-package-proof": packageProof(grant.key, input) },
        })
        .then((value) => {
          const result = inventory(value)
          if (
            controller.signal.aborted ||
            result.instance !== grant.instance ||
            result.location.directory !== input.directory ||
            (input.command && !isDeepStrictEqual(input.command.location, result.location))
          )
            throw new Error("connectionChanged")
          return result
        })
        .catch((error: unknown) => {
          if (
            error instanceof Error &&
            error.name === "InvalidRequestError" &&
            error.message === "localPackage.invalidTargetOrContent"
          )
            throw new PackageRefusal()
          close()
          throw new Error("connectionChanged")
        })
    },
  }
}
