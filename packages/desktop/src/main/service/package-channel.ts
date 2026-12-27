import { Predicate, Schema } from "effect"
import { isDeepStrictEqual } from "node:util"
import { Omnixa } from "@omnixa/client"
import { packageProof } from "@omnixa/plugin/package-grant"
import { lifecycleProof } from "@omnixa/plugin/package-lifecycle"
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
  const items = Predicate.isString(value) ? [value] : value

  return [...new Set(items)].sort()
}

/** The private descriptor and the ordinary HTTP password never cross the renderer bridge. */
export function openPackageChannel(
  input: Parameters<typeof decode>[0],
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

  const sidecar: SidecarCredentials.Data = {
    url: grant.server,
    password: grant.password,
  }

  if (grant.managementRead) {
    sidecar.managementRead = {
      instance: grant.managementRead.instance,
      key: grant.managementRead.key,
      directories: [...grant.managementRead.directories],
    }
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
    connection: (): LocalPackage.Connection | undefined =>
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
        .catch((cause: unknown) => {
          if (
            cause instanceof Error &&
            cause.name === "InvalidRequestError" &&
            cause.message === "localPackage.invalidTargetOrContent"
          )
            throw new PackageRefusal()
          close()
          throw new Error("connectionChanged")
        })
    },
  }
}

/** A lease-bound ordinary channel has its own authority and never reuses the pilot write credential. */
export function openOrdinaryPackageChannel(
  sidecar: SidecarCredentials.Data,
  transport: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = fetch,
) {
  const session = sidecar.lifecycle
  const authorization = SidecarCredentials.authorization(sidecar, sidecar.url)

  if (!session || !authorization) throw new Error("unavailable")
  const url = new URL(sidecar.url)

  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) ||
    url.origin !== sidecar.url ||
    !url.port
  )
    throw new Error("wrongTarget")
  const controller = new AbortController()

  const current = () =>
    !controller.signal.aborted &&
    SidecarCredentials.get() === sidecar &&
    sidecar.lifecycle === session &&
    session.expiresAt > Date.now()

  function close() {
    controller.abort()
    clearTimeout(expiry)
    unsubscribe()
  }

  const unsubscribe = SidecarCredentials.subscribe(() => {
    if (!current()) close()
  })

  const expiry = setTimeout(close, Math.max(0, session.expiresAt - Date.now()))
  expiry.unref()

  const check = () => {
    if (current()) return
    close()
    throw new Error("connectionChanged")
  }

  const client = Omnixa.make({
    baseUrl: sidecar.url,
    headers: { authorization },
    fetch: Object.assign(
      (input: RequestInfo | URL, options?: RequestInit) => transport(input, { ...options, redirect: "error" }),
      { preconnect: () => {} },
    ),
  })

  return {
    sidecar,
    session,
    signal: controller.signal,
    close,
    connection: (): LocalPackage.Connection | undefined =>
      current()
        ? {
            server: sidecar.url,
            instance: session.instance,
            directories: [...session.directories],
            lifecycle: true,
          }
        : undefined,
    async request(input: LocalPackage.Request, capabilities?: readonly string[]) {
      check()

      if (input.instance !== session.instance || (capabilities !== undefined && input.command?.action !== "install"))
        throw new Error("wrongTarget")

      // Listing invalid registered targets is necessary for offline withdrawal; the Server checks the exact record.
      try {
        const value = await client.server.localPackage(input, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
          headers: { "x-omnixa-package-proof": lifecycleProof(session.key, session.leaseID, input, capabilities) },
        })

        check()
        const result = inventory(value)

        if (
          result.instance !== session.instance ||
          result.location.directory !== input.directory ||
          (input.command && !isDeepStrictEqual(input.command.location, result.location))
        )
          throw new Error("wrongTarget")

        return result
      } catch (error) {
        check()

        if (
          error instanceof Error &&
          error.name === "InvalidRequestError" &&
          error.message === "localPackage.invalidTargetOrContent"
        )
          throw new PackageRefusal()
        close()
        throw new Error("connectionChanged", { cause: error })
      }
    },
  }
}
