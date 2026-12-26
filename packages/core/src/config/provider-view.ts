export * as ConfigProviderView from "./provider-view.js"

import { ConfigProvider } from "@omnixa/schema/config/provider"
import type { ModelSource } from "@omnixa/schema/model-source"
import { IntegrationConnection } from "../integration/connection.js"
import { Provider } from "../provider.js"

function mergeModel(previous: ConfigProvider.Model | undefined, next: ConfigProvider.Model | undefined) {
  const variants =
    next?.variants === undefined
      ? previous?.variants
      : next.variantsMode === "replace"
        ? next.variants
        : [
            ...new Set([...(previous?.variants ?? []).map((item) => item.id), ...next.variants.map((item) => item.id)]),
          ].map((id) => {
            const before = previous?.variants?.find((item) => item.id === id)
            const after = next.variants?.find((item) => item.id === id)
            return {
              id,
              settings: Provider.mergeOverlay(before?.settings, after?.settings),
              headers: Provider.mergeHeaders(before?.headers, after?.headers),
              body: Provider.mergeOverlay(before?.body, after?.body),
            }
          })
  return new ConfigProvider.Model({
    ...previous,
    ...next,
    variants,
    variantsMode: next?.variantsMode ?? previous?.variantsMode,
    settings: Provider.mergeOverlay(previous?.settings, next?.settings),
    headers: Provider.mergeHeaders(previous?.headers, next?.headers),
    body: Provider.mergeOverlay(previous?.body, next?.body),
    compatibility:
      previous?.compatibility || next?.compatibility
        ? { ...previous?.compatibility, ...next?.compatibility }
        : undefined,
    capabilities:
      previous?.capabilities || next?.capabilities ? { ...previous?.capabilities, ...next?.capabilities } : undefined,
    limit: previous?.limit || next?.limit ? { ...previous?.limit, ...next?.limit } : undefined,
  })
}

function mergeModels(previous: ConfigProvider.Info["models"], next: ConfigProvider.Info["models"]) {
  if (!previous && !next) return undefined
  return Object.fromEntries(
    [...new Set([...Object.keys(previous ?? {}), ...Object.keys(next ?? {})])].map((id) => [
      id,
      mergeModel(previous?.[id], next?.[id]),
    ]),
  )
}

function mergeDiscovery(previous: ConfigProvider.Info["discovery"], next: ConfigProvider.Info["discovery"]) {
  if (!previous && !next) return undefined
  return {
    ...previous,
    ...next,
    ...(previous?.list || next?.list ? { list: { ...previous?.list, ...next?.list } } : {}),
  }
}

/** Fold authored layers before applying a connection's differences. */
export function merge(previous: ConfigProvider.Info | undefined, next: ConfigProvider.Info) {
  return new ConfigProvider.Info({
    ...previous,
    ...next,
    settings: Provider.mergeOverlay(previous?.settings, next.settings),
    headers: Provider.mergeHeaders(previous?.headers, next.headers),
    body: Provider.mergeOverlay(previous?.body, next.body),
    discovery: mergeDiscovery(previous?.discovery, next.discovery),
    models: mergeModels(previous?.models, next.models),
    ...(previous?.connections || next.connections
      ? {
          connections: Object.fromEntries(
            [...new Set([...Object.keys(previous?.connections ?? {}), ...Object.keys(next.connections ?? {})])].map(
              (key) => {
                const before = previous?.connections?.[key]
                const after = next.connections?.[key]
                const replace =
                  after?.models !== undefined && (after.modelsMode ?? before?.modelsMode ?? "explicit") === "explicit"
                return [
                  key,
                  {
                    ...before,
                    ...after,
                    discovery: mergeDiscovery(before?.discovery, after?.discovery),
                    models: replace ? after.models : mergeModels(before?.models, after?.models),
                  },
                ]
              },
            ),
          ),
        }
      : {}),
  })
}

/** Missing connection configuration retains the old view, while explicit empty stays empty. */
export function connection(definition: ConfigProvider.Info, ref: ModelSource.ConnectionRef | undefined) {
  const key = IntegrationConnection.key(ref)
  const local = key === undefined ? undefined : definition.connections?.[key]
  if (!local) return definition
  const explicit = local.modelsMode === "explicit" || (local.modelsMode !== "inherit" && local.models !== undefined)
  const models = explicit
    ? Object.fromEntries(
        Object.entries(local.models ?? {}).map(([id, model]) => [id, mergeModel(definition.models?.[id], model)]),
      )
    : mergeModels(definition.models, local.models)
  return new ConfigProvider.Info({
    ...definition,
    disabled: definition.disabled === true || local.disabled === true,
    adoption: local.adoption && local.adoption.phase !== "ready" ? local.adoption : definition.adoption,
    discovery: mergeDiscovery(definition.discovery, local.discovery),
    models:
      models &&
      Object.fromEntries(
        Object.entries(models).map(([id, model]) => [
          id,
          definition.models?.[id]?.disabled === true ? new ConfigProvider.Model({ ...model, disabled: true }) : model,
        ]),
      ),
  })
}
