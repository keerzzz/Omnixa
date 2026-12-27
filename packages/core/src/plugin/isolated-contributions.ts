export * as IsolatedContributions from "./isolated-contributions.js"

import type { Plugin } from "@omnixa/plugin/effect"
import type { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { Agent } from "@omnixa/schema/agent"
import type { Connection } from "@omnixa/schema/connection"
import { Session } from "@omnixa/schema/session"
import { Cause, Effect, Exit, Result, Schema, Scope, Semaphore } from "effect"
import { Integration } from "../integration.js"
import { Provider } from "../provider.js"
import type { Rpc } from "../rpc.js"
import { State } from "../state.js"
import { Tool } from "../tool.js"
import { PluginHooks } from "./hooks.js"
import { IsolatedCatalog } from "./isolated-catalog.js"
import { IsolatedConnections } from "./isolated-connections.js"
import { IsolatedHooks } from "./isolated-hooks.js"
import type { IsolatedRoute } from "./isolated-route.js"
import { IsolatedSession } from "./isolated-session.js"
import { Producer } from "./service.js"

export interface Account {
  readonly accountID: string
  readonly label: string
  readonly createdAt: number
}

export interface Route {
  readonly management?: IsolatedRoute.Management
  readonly providerID: string
  readonly integrationID: string
  readonly package: "@omnixa/ai/providers/openai-compatible"
  readonly allowedHosts: readonly string[]
  readonly accounts: {
    ensure(account: Account, context: IsolatedSession.Context): Promise<Connection.CredentialInfo>
    remove(account: Account, context: IsolatedSession.Context): Promise<void>
    baseURL(connection: Connection.CredentialInfo): string | undefined
    operation?(
      this: void,
      method: string,
      input: PluginHostProtocol.JsonObject,
      context: IsolatedSession.Context,
    ): Promise<PluginHostProtocol.Json>
    chat(input: { connectionID: string; request: Request; context: IsolatedSession.Context }): Promise<Response>
  }
}

export interface Input {
  readonly context: Plugin.Context
  readonly owner: Rpc.Owner
  readonly capabilities: readonly string[]
  readonly session: () => Pick<
    ReturnType<typeof IsolatedSession.create>,
    "phase" | "active" | "callback" | "contribution" | "beginAttempt"
  >
  readonly routes?: readonly Route[]
  readonly host?: readonly IsolatedSession.HostOperation[]
}

const invalid = () => new IsolatedSession.Unavailable("invalid_contribution")
const unavailable = () => new IsolatedSession.Unavailable()
const denied = () => new IsolatedSession.Unavailable("permission_denied")
const assertion = Schema.Struct({
  sessionID: Session.ID,
  agent: Schema.optionalKey(Agent.ID),
  action: Schema.NonEmptyString,
  resources: Schema.NonEmptyArray(Schema.NonEmptyString),
  metadata: Schema.optionalKey(Schema.Record(Schema.String, Schema.MutableJson)),
  requireExplicitAsk: Schema.optionalKey(Schema.Boolean),
})
const capability = new Map([
  ["tool", "server.tool"],
  ["provider", "server.provider"],
  ["model", "server.provider"],
  ["integration", "server.integration"],
  ["hook", "server.hook"],
])

/** The existing Location registries own all executable behavior. Only validated, replayable data is retained here. */
export const create = Effect.fn("IsolatedContributions.create")(function* (input: Input) {
  const integration = yield* Integration.Service
  const hooks = yield* PluginHooks.Service
  const lock = Semaphore.makeUnsafe(1)
  const plugin = input.context
  let fenced = false
  const current = () =>
    !fenced &&
    input.owner.active() &&
    input.owner.managedPackage?.current() === true &&
    input.session().phase() === "active"
  const producer = new Producer({ id: input.owner.pluginID, revision: input.owner.managedPackage?.digest ?? "" })
  let declarations = new Map<string, IsolatedCatalog.Declaration>()
  let state = IsolatedCatalog.empty()
  const connections = IsolatedConnections.create(
    input,
    integration,
    current,
    (id) => state.integrations.get(Integration.ID.make(id))?.methods,
    (binding, modelID) => {
      const item = state.providers.get(Provider.ID.make(binding.providerID))?.get(binding.info.id)
      if (item?.binding !== binding || item.info.activation === "disabled") return false
      const model = item.models.find((entry) => entry.id === modelID)
      if (!model) return false
      const overlay = state.models.get(JSON.stringify([binding.providerID, modelID]))
      return overlay ? overlay.info?.enabled === true : model.enabled
    },
  )
  const transforms = new Map<string, State.Registration>()
  const routes = new Map<IsolatedConnections.Binding, State.Registration>()
  const listeners = new Map<string, State.Registration>()

  const owner: PluginHooks.AttemptOwner = {
    begin: (attempt) => {
      if (!current() || !input.session().active()) return undefined
      return Result.getOrUndefined(
        Result.try(() =>
          input.session().beginAttempt({
            ...attempt,
            host: input.host,
            deadline: Date.now() + Provider.DEFAULT_TIMEOUT_MS,
          }),
        ),
      )
    },
  }

  const install = (kind: string) => {
    if (kind === "integration")
      return integration.transform((editor) => {
        if (!current()) return
        for (const id of state.integrations.keys()) if (editor.get(id)) return
        for (const [id, entry] of state.integrations) {
          editor.update(id, (ref) => {
            ref.name = entry.name
          })
          for (const method of entry.methods) {
            if (method.type === "external") editor.method.update({ integrationID: id, method })
            if (method.type === "key") editor.method.update({ integrationID: id, method })
          }
          const active = connections.forIntegration(id).filter((binding) => {
            const entries = state.providers.get(Provider.ID.make(binding.providerID))
            if (!entries) return true
            const item = entries.get(binding.info.id)
            return (
              item?.binding === binding &&
              item.info.activation !== "disabled" &&
              item.models.some((model) => model.enabled)
            )
          })
          editor.runtime(id, active)
        }
      })
    if (kind === "provider")
      return plugin.provider.transform((editor) => {
        if (!current()) return
        for (const id of state.providers.keys()) if (editor.get(id)) return
        for (const [id, entries] of state.providers) {
          const first = entries.values().next().value
          if (!first) continue
          const source =
            editor.scope?.providerID === id
              ? editor.scope.connection
              : editor.connection(first.binding.route.integrationID)
          const item = source?.type === "credential" ? entries.get(source.id) : undefined
          if (
            !item?.binding.current() ||
            integration.connection.managed?.(
              Integration.ID.make(item.binding.route.integrationID),
              item.binding.info.id,
            ) !== item.binding
          )
            continue
          editor.add({ info: item.info, models: item.models, sourceConnection: item.binding.info })
        }
      })
    if (kind === "model")
      return plugin.model.transform((editor) => {
        if (!current()) return
        const owned = (id: string) => {
          const record = editor.provider.get(id)
          if (record?.sourceConnection?.type !== "credential") return false
          const item = state.providers.get(Provider.ID.make(id))?.get(record.sourceConnection.id)
          return (
            item?.binding.current() === true &&
            record.provider.settings?.baseURL === item.binding.baseURL &&
            record.provider.package === item.binding.route.package
          )
        }
        for (const edit of state.models.values()) {
          if (!owned(edit.providerID) || !editor.get(edit.providerID, edit.modelID)) continue
          if (!edit.info) {
            editor.remove(edit.providerID, edit.modelID)
            continue
          }
          editor.update(edit.providerID, edit.modelID, (draft) => {
            // oxlint-disable-next-line no-restricted-globals -- The mutable model draft has schema-owned keys; clear every own property before replacing the stored copy.
            for (const key of Object.keys(draft)) Reflect.deleteProperty(draft, key)
            Object.assign(draft, structuredClone(edit.info))
          })
        }
        const selected = state.defaultModel
        if (selected && owned(selected.providerID) && editor.get(selected.providerID, selected.modelID))
          editor.default.set(selected.providerID, selected.modelID)
      })
    return plugin.tool.transform((editor) => {
      if (!current()) return
      for (const id of state.tools.keys()) if (editor.get(id)) return
      for (const tool of state.tools.values()) editor.add(tool)
    })
  }

  const check = Effect.fnUntraced(function* (next: IsolatedCatalog.Snapshot) {
    for (const id of next.integrations.keys()) {
      if (state.integrations.has(id)) continue
      if ((yield* integration.get(id)) || (yield* integration.connection.active(id))) yield* Effect.fail(invalid())
    }
    for (const id of next.providers.keys()) {
      if (state.providers.has(id)) continue
      const existing = yield* plugin.provider.get({ providerID: id }).pipe(Effect.option)
      if (existing._tag === "Some") yield* Effect.fail(invalid())
    }
    if (next.tools.size) {
      const installed = yield* plugin.tool.list()
      for (const [id, tool] of next.tools) {
        if (Tool.registrationError(tool) || (!state.tools.has(id) && installed.some((item) => item.id === id)))
          yield* Effect.fail(invalid())
      }
    }
  })

  const publish = Effect.fnUntraced(function* (
    next: IsolatedCatalog.Snapshot,
    proposed: Map<string, IsolatedCatalog.Declaration>,
  ) {
    state = next
    declarations = proposed
    connections.prune()
    const selected = new Set(
      [...state.providers.values()].flatMap((entries) => [...entries.values()].map((item) => item.binding)),
    )
    for (const [item, registration] of routes) {
      if (selected.has(item)) continue
      routes.delete(item)
      yield* registration.dispose
    }
    for (const item of selected) {
      if (routes.has(item)) continue
      const registration: State.Registration = yield* hooks.registerRoute(
        {
          owner,
          baseURL: item.baseURL,
          providerID: item.providerID,
          integrationID: item.route.integrationID,
          activationGeneration: item.activationGeneration,
          accountID: item.account.accountID,
          connectionID: item.info.id,
          accounts: item.route.accounts,
          current: () =>
            routes.get(item) === registration &&
            integration.connection.managed?.(Integration.ID.make(item.route.integrationID), item.info.id) === item,
        },
        producer,
      )
      routes.set(item, registration)
    }
    const required = new Set([...proposed.values()].map((item) => item.kind))
    for (const [kind, registration] of transforms) {
      if (required.has(kind)) continue
      transforms.delete(kind)
      yield* registration.dispose
    }
    for (const kind of required) {
      if (!transforms.has(kind)) {
        transforms.set(kind, yield* install(kind))
        continue
      }
      if (kind === "provider") yield* plugin.provider.reload()
      if (kind === "model") yield* plugin.model.reload()
      if (kind === "integration") yield* integration.reload()
      if (kind === "tool") yield* plugin.tool.reload()
    }
  })

  const register = Effect.fn("IsolatedContributions.register")(
    function* (registration: PluginHostProtocol.Registration, options: { signal?: AbortSignal } = {}) {
      const kind = registration.kind
      const key = registration.contributionID
      const required = capability.get(kind)
      if (!required || !input.capabilities.includes(required))
        return yield* Effect.fail(new IsolatedSession.Unavailable("unsupported_capability"))
      if (options.signal?.aborted || !current()) return yield* Effect.fail(unavailable())
      const scope = yield* Scope.Scope
      if (kind === "hook") {
        if (declarations.has(key)) return yield* Effect.fail(invalid())
        const active = () => current() && !options.signal?.aborted && listeners.get(key) === hook
        const hook: State.Registration = yield* IsolatedHooks.register(
          input,
          registration,
          hooks,
          producer,
          owner,
          active,
        )
        const previous = listeners.get(key)
        listeners.set(key, hook)
        if (previous) yield* previous.dispose
        return Effect.suspend(() => {
          if (listeners.get(key) !== hook) return Effect.void
          listeners.delete(key)
          return hook.dispose
        })
      }
      if (listeners.has(key) || (declarations.has(key) && declarations.get(key)?.kind !== kind))
        return yield* Effect.fail(invalid())
      const active = () => current() && !options.signal?.aborted && declarations.get(key) === declaration
      const declaration: IsolatedCatalog.Declaration = yield* Effect.try({
        try: () => IsolatedCatalog.decode(input, registration, connections, active),
        catch: invalid,
      })
      const proposed = new Map(declarations).set(key, declaration)
      const next = yield* Effect.try({ try: () => IsolatedCatalog.replay(proposed), catch: invalid })
      yield* check(next)
      if (!current() || options.signal?.aborted) return yield* Effect.fail(unavailable())
      yield* State.batch(publish(next, proposed))
      return lock.withPermits(1)(
        Effect.suspend(() => {
          if (declarations.get(key) !== declaration || fenced) return Effect.void
          const updated = new Map(declarations)
          updated.delete(key)
          return State.batch(publish(IsolatedCatalog.replay(updated, true), updated)).pipe(Scope.provide(scope))
        }),
      )
    },
    (effect) => lock.withPermits(1)(effect),
  )

  function allow(request: PluginHostProtocol.HostRequest, context?: IsolatedSession.Context) {
    if (!input.owner.managedPackage) return false
    if (request.service === "permission" && request.method === "assert") return current()
    return connections.allowed(request, context)
  }
  const handle = Effect.fn("IsolatedContributions.handle")(function* (
    request: PluginHostProtocol.HostRequest,
    context: IsolatedSession.Context,
  ): Effect.fn.Return<PluginHostProtocol.Json, IsolatedSession.Unavailable> {
    const valid = () => allow(request, context) && !context.signal.aborted && context.deadline > Date.now()
    if (!valid()) return yield* Effect.fail(unavailable())
    if (request.service === "integration") return yield* connections.handle(request, context)
    const value = yield* Schema.decodeUnknownEffect(assertion, { onExcessProperty: "error" })(request.input).pipe(
      Effect.mapError(denied),
    )
    if (context.origin.sessionID !== undefined && context.origin.sessionID !== value.sessionID)
      return yield* Effect.fail(denied())
    // The existing forPlugin permission port restricts action namespaces before consulting Permission.
    const result = yield* Effect.gen(function* () {
      const session = yield* plugin.session.get({ sessionID: value.sessionID })
      if (
        !valid() ||
        session.location.directory !== plugin.location.directory ||
        session.location.workspaceID !== plugin.location.workspaceID ||
        (value.agent !== undefined && value.agent !== session.agent)
      )
        yield* Effect.fail(denied())
      yield* plugin.permission.assert({ ...value, agent: session.agent })
    }).pipe(Effect.exit)
    if (Exit.isFailure(result) && Cause.hasInterruptsOnly(result.cause)) return yield* Effect.interrupt
    if (Exit.isFailure(result) || !valid()) return yield* Effect.fail(denied())
    return null
  })

  function fence() {
    if (fenced) return
    fenced = true
    connections.fence()
    // Hook registration disposal is synchronous: new snapshots must not capture a retired wrapper.
    for (const item of [...listeners.values(), ...routes.values()]) Effect.runSync(item.dispose)
    listeners.clear()
    routes.clear()
    declarations.clear()
    // Only the previous integration IDs are still needed to serve local history to captured hooks.
    state = { ...IsolatedCatalog.empty(), integrations: state.integrations }
    const registrations = [...transforms.values()]
    transforms.clear()
    if (registrations.length)
      Effect.runFork(State.batch(Effect.forEach(registrations, (item) => item.dispose, { discard: true })))
  }

  return { allow, handle, register, fence, resolveHandle: connections.resolveHandle }
})
