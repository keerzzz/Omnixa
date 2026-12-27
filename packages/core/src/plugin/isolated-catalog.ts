export * as IsolatedCatalog from "./isolated-catalog.js"

import { isDeepStrictEqual } from "node:util"
import type { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { Connection } from "@omnixa/schema/connection"
import { Model } from "@omnixa/schema/model"
import { Provider } from "@omnixa/schema/provider"
import type { Tool } from "@omnixa/schema/tool"
import { Schema } from "effect"
import { Integration } from "../integration.js"
import { IsolatedConnections } from "./isolated-connections.js"
import type { IsolatedContributions } from "./isolated-contributions.js"
import { IsolatedSession } from "./isolated-session.js"
import { IsolatedTools } from "./isolated-tools.js"

type Method = Integration.KeyMethod | Integration.ExternalMethod
interface Item {
  readonly info: Provider.Info
  readonly binding: IsolatedConnections.Binding
  readonly models: readonly Model.Info[]
}
interface IntegrationDefinition {
  readonly name: string
  readonly methods: readonly Method[]
}
interface Overlay {
  readonly providerID: Provider.ID
  readonly modelID: Model.ID
  readonly info?: Model.Info
}
export interface Snapshot {
  readonly integrations: Map<Integration.ID, IntegrationDefinition>
  readonly providers: Map<Provider.ID, ReadonlyMap<string, Item>>
  readonly tools: Map<string, Tool.Info>
  readonly models: Map<string, Overlay>
  defaultModel?: { providerID: Provider.ID; modelID: Model.ID }
}

const fields = {
  providerID: Provider.ID,
  modelID: Model.ID,
}
const method = Schema.Union([Integration.KeyMethod, Integration.ExternalMethod])
const operation = Schema.Union([
  Schema.Struct({ op: Schema.Literal("integration.upsert"), id: Integration.ID, name: Schema.NonEmptyString }),
  Schema.Struct({ op: Schema.Literal("integration.remove"), id: Integration.ID }),
  Schema.Struct({
    op: Schema.Literals(["integration.method.set", "integration.method.remove"]),
    integrationID: Integration.ID,
    method,
  }),
  Schema.Struct({
    op: Schema.Literal("provider.upsert"),
    info: Provider.Info,
    models: Schema.optionalKey(Schema.Array(Model.Info)),
    sourceConnection: Schema.optionalKey(Connection.CredentialInfo),
  }),
  Schema.Struct({ op: Schema.Literal("provider.remove"), providerID: Provider.ID }),
  Schema.Struct({
    op: Schema.Literal("provider.models.set"),
    providerID: Provider.ID,
    models: Schema.Array(Model.Info),
  }),
  Schema.Struct({ op: Schema.Literal("provider.models.remove"), ...fields }),
  Schema.Struct({ op: Schema.Literals(["model.default.set", "model.remove"]), ...fields }),
  Schema.Struct({ op: Schema.Literal("model.update"), ...fields, info: Model.Info }),
])
const definition = Schema.Struct({
  operations: Schema.NonEmptyArray(operation),
  callbacks: Schema.Record(Schema.String, Schema.Never),
})
const strict = { onExcessProperty: "error" } as const
const invalid = () => new IsolatedSession.Unavailable("invalid_contribution")

export function empty(): Snapshot {
  return { integrations: new Map(), providers: new Map(), tools: new Map(), models: new Map() }
}

export interface Declaration {
  readonly kind: string
  readonly apply: (state: Snapshot) => void
}

/** Resolve the child declarations into plain data before touching a single State editor. */
export function decode(
  input: IsolatedContributions.Input,
  registration: PluginHostProtocol.Registration,
  connections: ReturnType<typeof IsolatedConnections.create>,
  current: () => boolean,
): Declaration {
  const kind = registration.kind
  if (kind === "tool") {
    const tools = IsolatedTools.decode(input, registration, current)
    return {
      kind,
      apply: (state) => {
        for (const item of tools) {
          if ((item.op === "tool.add") === state.tools.has(item.id)) throw invalid()
          if (item.op === "tool.remove") state.tools.delete(item.id)
          else state.tools.set(item.id, item.tool)
        }
      },
    }
  }
  const decoded = Schema.decodeUnknownSync(definition, strict)(registration.definition)
  if (registration.callbackIDs.length || decoded.operations.some((item) => !item.op.startsWith(kind + ".")))
    throw invalid()
  // Pin the actual enrollment before the first replay. A later account switch, removal or
  // same-ID re-enrollment must not silently change the target of an accepted declaration.
  const sources = new Map<typeof operation.Type, IsolatedConnections.Binding>()
  for (const op of decoded.operations) {
    if (op.op !== "provider.upsert") continue
    const eligible = connections.forIntegration(op.info.integrationID ?? op.info.id)
    const binding = op.sourceConnection
      ? connections.lookup(op.sourceConnection.id)
      : eligible.length === 1
        ? eligible[0]
        : undefined
    if (!binding || (op.sourceConnection && !isDeepStrictEqual(op.sourceConnection, binding.info))) throw invalid()
    sources.set(op, binding)
  }
  return {
    kind,
    apply: (state) => {
      for (const op of decoded.operations) {
        switch (op.op) {
          case "integration.upsert": {
            if (
              !op.id ||
              !(
                op.id === input.owner.pluginID ||
                op.id.startsWith(input.owner.pluginID + ".") ||
                input.routes?.some((route) => route.integrationID === op.id)
              )
            )
              throw invalid()
            state.integrations.set(op.id, { name: op.name, methods: state.integrations.get(op.id)?.methods ?? [] })
            break
          }
          case "integration.remove":
            if (!state.integrations.delete(op.id)) throw invalid()
            break
          case "integration.method.set":
          case "integration.method.remove": {
            const item = state.integrations.get(op.integrationID)
            const method = op.method
            if (
              !item ||
              (method.type === "external" && !method.id) ||
              method.form?.some(
                (field) => field.type === "external" || (field.type === "string" && field.pattern !== undefined),
              )
            )
              throw invalid()
            const methods = item.methods.filter(
              (candidate) =>
                candidate.type !== method.type ||
                (candidate.type === "external" && method.type === "external" && candidate.id !== method.id),
            )
            if (op.op === "integration.method.remove" && methods.length === item.methods.length) throw invalid()
            if (op.op === "integration.method.set") methods.push(method)
            state.integrations.set(op.integrationID, { ...item, methods })
            break
          }
          case "provider.upsert": {
            const info = op.info
            const binding = sources.get(op)
            if (
              !binding?.current() ||
              !state.integrations.has(Integration.ID.make(binding.route.integrationID)) ||
              binding.route.providerID !== info.id ||
              binding.route.integrationID !== (info.integrationID ?? info.id) ||
              info.package !== binding.route.package ||
              info.package !== "@omnixa/ai/providers/openai-compatible" ||
              info.canonical !== undefined ||
              info.settings !== undefined ||
              info.headers !== undefined ||
              info.body !== undefined
            )
              throw invalid()
            const models = validateModels(op.models ?? [], info)
            const entries = new Map(state.providers.get(info.id))
            entries.set(binding.info.id, { info: { ...info, settings: { baseURL: binding.baseURL } }, binding, models })
            state.providers.set(info.id, entries)
            break
          }
          case "provider.remove":
            if (!state.providers.delete(op.providerID)) throw invalid()
            break
          case "provider.models.set":
          case "provider.models.remove": {
            const items = state.providers.get(op.providerID)
            if (!items || (op.op === "provider.models.remove" && !hasModel(items, op.modelID))) throw invalid()
            state.providers.set(
              op.providerID,
              new Map(
                [...items].map(([id, item]) => [
                  id,
                  {
                    ...item,
                    models:
                      op.op === "provider.models.set"
                        ? validateModels(op.models, item.info)
                        : item.models.filter((model) => model.id !== op.modelID),
                  },
                ]),
              ),
            )
            break
          }
          case "model.default.set":
          case "model.update":
          case "model.remove": {
            const items = state.providers.get(op.providerID)
            const key = JSON.stringify([op.providerID, op.modelID])
            if (!items || !hasModel(items, op.modelID)) throw invalid()
            if (op.op === "model.default.set") {
              if (state.models.has(key) && !state.models.get(key)?.info) throw invalid()
              state.defaultModel = { providerID: op.providerID, modelID: op.modelID }
              break
            }
            if (op.op === "model.update") {
              if (op.info.id !== op.modelID) throw invalid()
              for (const item of items.values()) validateModels([op.info], item.info)
            }
            state.models.set(key, {
              providerID: op.providerID,
              modelID: op.modelID,
              info: op.op === "model.update" ? op.info : undefined,
            })
            break
          }
        }
      }
    },
  }
}

function hasModel(items: ReadonlyMap<string, Item>, modelID: Model.ID) {
  return [...items.values()].some((item) => item.models.some((model) => model.id === modelID))
}

function validateModels(models: readonly Model.Info[], provider: Provider.Info) {
  if (new Set(models.map((item) => item.id)).size !== models.length) throw invalid()
  for (const model of models) {
    if (
      !model.id ||
      !model.modelID ||
      model.providerID !== provider.id ||
      (model.package !== undefined && model.package !== provider.package) ||
      model.canonical !== undefined ||
      model.settings !== undefined ||
      model.headers !== undefined ||
      model.body !== undefined ||
      model.metadata?.quota !== undefined ||
      model.variants.some(
        (variant) => variant.settings !== undefined || variant.headers !== undefined || variant.body !== undefined,
      )
    )
      throw invalid()
  }
  return models
}

/** A withdrawn base invalidates its dependent operations as a unit; they cannot regain authority by ID reuse. */
export function replay(proposed: Map<string, Declaration>, withdrawing = false) {
  let state = empty()
  for (const [id, registration] of proposed) {
    const next: Snapshot = {
      integrations: new Map(state.integrations),
      providers: new Map(state.providers),
      models: new Map(state.models),
      tools: new Map(state.tools),
      defaultModel: state.defaultModel,
    }
    try {
      registration.apply(next)
      state = next
    } catch (error) {
      if (!withdrawing) throw error
      proposed.delete(id)
    }
  }
  return state
}
