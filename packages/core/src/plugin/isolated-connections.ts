export * as IsolatedConnections from "./isolated-connections.js"

import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { Connection } from "@omnixa/schema/connection"
import { Effect, Schema, Semaphore } from "effect"
import { Integration } from "../integration.js"
import type { IsolatedContributions } from "./isolated-contributions.js"
import { IsolatedRoute } from "./isolated-route.js"
import { IsolatedSession } from "./isolated-session.js"

const Label = Schema.NonEmptyString.check(Schema.isMaxLength(128))
const Enrollment = Schema.Struct({
  integrationID: Integration.ID,
  accountID: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/)),
  createdAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  label: Label,
})
const Status = Schema.NullOr(
  Schema.Struct({
    status: Schema.Literal("needs_auth"),
    // No clickable URL from plugin-supplied authentication status.
    message: Schema.NonEmptyString.check(Schema.isMaxLength(512)),
  }),
)
const resolve = Schema.Struct({ integrationID: Integration.ID, connection: Connection.CredentialInfo })
const status = Schema.Struct({ ...resolve.fields, status: Status })
const identity = Schema.Struct({ integrationID: Integration.ID })
const lookup = Schema.Struct({ ...identity.fields, connectionID: Schema.NonEmptyString })
const rate = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
const test = Schema.Struct({
  ...lookup.fields,
  model: Label,
  expectedBilling: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("free") }),
    Schema.Struct({ kind: Schema.Literal("credits"), rate, discountedRate: Schema.optionalKey(rate) }),
  ]),
})
const strict = { onExcessProperty: "error" } as const
const failure = () => new IsolatedSession.Unavailable("operation_unavailable")
const methods = new Set([
  "connection.active",
  "connection.status",
  "connection.resolve",
  "connection.ensure",
  "connection.remove",
  "connection.balance",
  "connection.renew",
  "connection.models",
  "connection.test",
  "connection.logs",
])

export interface Binding extends Integration.ManagedConnection {
  readonly route: IsolatedContributions.Route
  readonly account: IsolatedContributions.Account
}

export function create(
  input: IsolatedContributions.Input,
  integration: Integration.Interface,
  current: () => boolean,
  owned: (integrationID: string) => readonly Integration.Method[] | undefined,
  testable: (binding: Binding, modelID: string) => boolean,
) {
  const enrolled = new Map<string, Binding>()
  const handles = new Map<string, { binding: Binding; expiresAt: number }>()
  const lock = Semaphore.makeUnsafe(1)
  const routeFor = (id: string) => input.routes?.find((route) => route.integrationID === id)
  const allowed = (request: PluginHostProtocol.HostRequest, context?: IsolatedSession.Context) => {
    if (request.service !== "integration" || !methods.has(request.method)) return false
    if (
      !input.capabilities.includes("server.integration") ||
      (context && !context.permissions.includes("server.integration"))
    )
      return false
    if (request.method === "connection.logs")
      return (
        current() ||
        Boolean(
          context?.inflight &&
            input.session().phase() === "draining" &&
            !context.signal.aborted &&
            context.deadline > Date.now(),
        )
      )
    if (!current()) return false
    if (!request.input || typeof request.input !== "object" || Array.isArray(request.input)) return false
    const id = request.input.integrationID
    if (typeof id !== "string" || !owned(id)) return false
    if (request.method === "connection.active" || request.method === "connection.status") return true
    if (
      !input.capabilities.includes("server.network.loopback") ||
      (context && !context.permissions.includes("server.network.loopback"))
    )
      return false
    const route = routeFor(id)
    if (!route) return false
    if (["connection.ensure", "connection.remove", "connection.resolve"].includes(request.method)) return true
    if (
      !route.accounts.operation ||
      !context ||
      !route.management ||
      route.management.rpcID !== input.owner.managedPackage?.managementRpc ||
      typeof request.input.connectionID !== "string"
    )
      return false
    const binding = enrolled.get(request.input.connectionID)
    if (
      !binding?.current() ||
      binding.route !== route ||
      !IsolatedRoute.matches(route.management, request.method, request.input, context, binding.account.accountID)
    )
      return false
    return (
      request.method !== "connection.test" ||
      (typeof request.input.model === "string" && usable(binding) && testable(binding, request.input.model))
    )
  }
  const forgetHandles = (binding: Binding) => {
    for (const [id, record] of handles) if (record.binding === binding) handles.delete(id)
  }
  const revoke = (binding: Binding) => {
    enrolled.delete(binding.info.id)
    forgetHandles(binding)
  }
  const usable = (binding: Binding) =>
    integration.connection.managed?.(Integration.ID.make(binding.route.integrationID), binding.info.id) === binding
  function resolveHandle(handle: string, integrationID: string, host: string) {
    const entry = handles.get(handle)
    if (!entry) return undefined
    if (!usable(entry.binding) || Date.now() >= entry.expiresAt) {
      handles.delete(handle)
      return undefined
    }
    const binding = entry.binding
    if (binding.route.integrationID !== integrationID || new URL(binding.baseURL).host !== host) return undefined
    return binding.info
  }
  const handle = Effect.fn("IsolatedConnections.handle")(function* (
    request: PluginHostProtocol.HostRequest,
    context: IsolatedSession.Context,
  ): Effect.fn.Return<PluginHostProtocol.Json, IsolatedSession.Unavailable> {
    const valid = () => !context.signal.aborted && context.deadline > Date.now() && allowed(request, context)
    if (!valid()) return yield* Effect.fail(failure())
    const data = request.input
    const method = request.method
    if (method === "connection.logs") {
      const command = yield* Schema.decodeUnknownEffect(identity, strict)(data).pipe(Effect.mapError(failure))
      const route = routeFor(command.integrationID)
      if (!route?.accounts.operation || !owned(command.integrationID)) return { logs: [] }
      const result = yield* Effect.tryPromise({
        try: () => route.accounts.operation!(method, { ...command }, context),
        catch: failure,
      })
      if (!valid()) return yield* Effect.fail(failure())
      return result
    }
    if (method === "connection.active") {
      const command = yield* Schema.decodeUnknownEffect(identity, strict)(data).pipe(Effect.mapError(failure))
      const connection = yield* integration.connection.active(command.integrationID)
      const binding = connection?.type === "credential" ? enrolled.get(connection.id) : undefined
      if (!valid() || !binding?.current() || binding.route.integrationID !== command.integrationID) return null
      return projection(binding.info)
    }
    if (method === "connection.ensure" || method === "connection.remove") {
      const command = yield* Schema.decodeUnknownEffect(Enrollment, strict)(data).pipe(Effect.mapError(failure))
      const route = routeFor(command.integrationID)
      const registration = owned(command.integrationID)?.find((item) => item.type === "external")
      if (!route || registration?.type !== "external") return yield* Effect.fail(failure())
      const account = Object.freeze({
        accountID: command.accountID,
        label: command.label,
        createdAt: command.createdAt,
      })
      return yield* lock.withPermits(1)(
        Effect.gen(function* () {
          if (!valid()) return yield* Effect.fail(failure())
          const existing = [...enrolled.values()].find(
            (item) => item.route === route && item.account.accountID === account.accountID,
          )
          if (existing && !isDeepStrictEqual(existing.account, account)) return yield* Effect.fail(failure())
          if (method === "connection.remove") {
            if (!existing) return null
            yield* Effect.tryPromise({ try: () => route.accounts.remove(account, context), catch: failure })
            revoke(existing)
            yield* integration.reload()
            if (!valid()) return yield* Effect.fail(failure())
            return null
          }
          if (existing) return projection(existing.info)
          if (enrolled.size >= 128) return yield* Effect.fail(failure())
          const result = yield* Effect.tryPromise({
            try: () => route.accounts.ensure(account, context),
            catch: failure,
          })
          const info = yield* Schema.decodeUnknownEffect(
            Connection.CredentialInfo,
            strict,
          )(result).pipe(Effect.mapError(failure))
          if (
            !valid() ||
            !info.id.startsWith("isolated_") ||
            info.method !== "external" ||
            info.label !== account.label ||
            info.status !== undefined ||
            enrolled.has(info.id)
          )
            return yield* Effect.fail(failure())
          const baseURL = yield* Effect.try({
            try: () => {
              const baseURL = route.accounts.baseURL(info)
              if (!baseURL) throw failure()
              const url = new URL(baseURL)
              if (
                url.protocol !== "http:" ||
                url.hostname !== "127.0.0.1" ||
                !url.port ||
                !route.allowedHosts.includes(url.host) ||
                baseURL !== url.origin + "/accounts/" + account.accountID + "/v1"
              )
                throw failure()
              return baseURL
            },
            catch: failure,
          })
          const binding: Binding = {
            account,
            info: Object.freeze(info),
            baseURL,
            route,
            methodID: registration.id,
            activationGeneration: input.owner.activationGeneration,
            providerID: route.providerID,
            current: () =>
              current() &&
              enrolled.get(info.id) === binding &&
              owned(command.integrationID)?.some((item) => item.type === "external" && item.id === registration.id) ===
                true,
          }
          enrolled.set(info.id, binding)
          yield* integration.reload()
          if (!valid()) return yield* Effect.fail(failure())
          return projection(info)
        }),
      )
    }
    if (method === "connection.status" || method === "connection.resolve") {
      const command =
        method === "connection.status"
          ? yield* Schema.decodeUnknownEffect(
              status,
              strict,
            )(data).pipe(
              Effect.map((parsed) => ({ ...parsed, update: true as const })),
              Effect.mapError(failure),
            )
          : yield* Schema.decodeUnknownEffect(
              resolve,
              strict,
            )(data).pipe(
              Effect.map((parsed) => ({ ...parsed, update: false as const })),
              Effect.mapError(failure),
            )
      const binding = enrolled.get(command.connection.id)
      if (
        !binding?.current() ||
        binding.route.integrationID !== command.integrationID ||
        !isDeepStrictEqual(binding.info, command.connection)
      )
        return yield* Effect.fail(failure())
      if (command.update) {
        if (command.status) forgetHandles(binding)
        yield* integration.connection.status({
          integrationID: command.integrationID,
          connection: binding.info,
          status: command.status ?? undefined,
        })
        return null
      }
      if (!usable(binding)) return yield* Effect.fail(failure())
      const now = Date.now()
      for (const [id, item] of handles) if (item.expiresAt <= now || !item.binding.current()) handles.delete(id)
      if (handles.size >= 128) return yield* Effect.fail(failure())
      const credentialHandle = randomUUID()
      const expiresAt = now + 30_000
      handles.set(credentialHandle, { binding, expiresAt })
      return { credentialHandle, expiresAt }
    }
    const command = yield* Schema.decodeUnknownEffect(
      method === "connection.test" ? test : lookup,
      strict,
    )(data).pipe(Effect.mapError(failure))
    const binding = enrolled.get(command.connectionID)
    const operation = binding?.route.accounts.operation
    if (!binding?.current() || !operation || binding.route.integrationID !== command.integrationID || !valid())
      return yield* Effect.fail(failure())
    const result = yield* Effect.tryPromise({ try: () => operation(method, { ...command }, context), catch: failure })
    if (!valid() || !binding.current()) return yield* Effect.fail(failure())
    return result
  })

  return {
    allowed,
    handle,
    resolveHandle,
    lookup: (id: string) => enrolled.get(id),
    forIntegration: (id: string) =>
      [...enrolled.values()].filter((item) => item.route.integrationID === id && item.current()),
    prune: () => {
      for (const item of enrolled.values()) if (!item.current()) revoke(item)
    },
    fence: () => {
      handles.clear()
      enrolled.clear()
    },
  }
}

function projection(info: Connection.CredentialInfo) {
  return { type: info.type, id: info.id, label: info.label, method: info.method }
}
