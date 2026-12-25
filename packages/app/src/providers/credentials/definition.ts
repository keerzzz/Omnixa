import type {
  ConfigModel,
  ModelSourceConnectionRef,
  ProviderDefinitionInfo,
  ProviderDefinitionSaveInput,
} from "@omnixa/client/promise"
import { mergeHeaders, mergeOverlay } from "@omnixa/util/overlay"
import { isRecord } from "@omnixa/util/record"
import { connectionRefKey } from "../models/key"

export function connectionDefinition(info: ProviderDefinitionInfo, connection: ModelSourceConnectionRef | undefined) {
  const local = connection && info.definition.connections?.[connectionRefKey(connection)]

  if (!local) return info
  const explicit = local.modelsMode === "explicit" || (local.modelsMode !== "inherit" && local.models !== undefined)
  const models = Object.fromEntries(
    [
      ...new Set([...(explicit ? [] : Object.keys(info.definition.models ?? {})), ...Object.keys(local.models ?? {})]),
    ].map((id) => [id, mergeModel(info.definition.models?.[id], local.models?.[id])]),
  )

  return {
    ...info,
    definition: {
      ...info.definition,
      disabled: info.definition.disabled === true || local.disabled === true,
      models,
      discovery: {
        ...info.definition.discovery,
        ...local.discovery,
        ...(info.definition.discovery?.list || local.discovery?.list
          ? {
              list: { ...info.definition.discovery?.list, ...local.discovery?.list },
            }
          : {}),
      },
      adoption:
        info.definition.adoption && info.definition.adoption.phase !== "ready"
          ? info.definition.adoption
          : (local.adoption ?? info.definition.adoption),
    },
  }
}

function mergeModel(previous: ConfigModel | undefined, next: ConfigModel | undefined): ConfigModel {
  return {
    ...previous,
    ...next,
    disabled: previous?.disabled === true ? true : (next?.disabled ?? previous?.disabled),
    settings: mergeOverlay(previous?.settings, next?.settings),
    headers: mergeHeaders(previous?.headers, next?.headers),
    body: mergeOverlay(previous?.body, next?.body),
    limit: previous?.limit || next?.limit ? { ...previous?.limit, ...next?.limit } : undefined,
    capabilities:
      previous?.capabilities || next?.capabilities ? { ...previous?.capabilities, ...next?.capabilities } : undefined,
    compatibility:
      previous?.compatibility || next?.compatibility
        ? { ...previous?.compatibility, ...next?.compatibility }
        : undefined,
    variants:
      next?.variants === undefined
        ? previous?.variants
        : next.variantsMode === "replace"
          ? next.variants
          : [
              ...new Set([
                ...(previous?.variants ?? []).map((variant) => variant.id),
                ...next.variants.map((variant) => variant.id),
              ]),
            ].map((id) => {
              const before = previous?.variants?.find((variant) => variant.id === id)
              const after = next.variants?.find((variant) => variant.id === id)
              return {
                id,
                settings: mergeOverlay(before?.settings, after?.settings),
                headers: mergeHeaders(before?.headers, after?.headers),
                body: mergeOverlay(before?.body, after?.body),
              }
            }),
  }
}

/** Keep shared values inherited until the user changes them in this connection editor. */
export function connectionPatch(
  info: ProviderDefinitionInfo | undefined,
  connection: ModelSourceConnectionRef | undefined,
  patch: ProviderDefinitionSaveInput["patch"],
  membership: "preserve" | "explicit",
): NonNullable<ProviderDefinitionSaveInput["connectionPatch"]> {
  const visible = info && connectionDefinition(info, connection).definition
  const local = connection && info?.definition.connections?.[connectionRefKey(connection)]
  const set = patch.set

  return {
    set: {
      ...(set?.models !== undefined
        ? {
            modelsMode:
              membership === "explicit" ? "explicit" : (local?.modelsMode ?? (local?.models ? "explicit" : "inherit")),
            models: Object.fromEntries(
              Object.entries(set.models).map(([id, model]) => {
                const before = visible?.models?.[id]
                const changed = difference(model, before)
                // Costs, quotes and discovery seeds have required fields. Only split partial overrides.
                return [
                  id,
                  {
                    ...changed,
                    limit: difference(model.limit, before?.limit),
                    capabilities: difference(model.capabilities, before?.capabilities),
                    compatibility: difference(model.compatibility, before?.compatibility),
                  },
                ]
              }),
            ),
          }
        : {}),
      discovery: difference(set?.discovery, visible?.discovery),
    },
    unset: patch.unset?.filter(
      (
        path,
      ): path is Extract<
        NonNullable<ProviderDefinitionSaveInput["patch"]["unset"]>[number],
        readonly ["models", ...unknown[]] | readonly ["discovery"] | readonly ["discovery", "list", ...unknown[]]
      > => {
        if (path[0] !== "models" && !(path[0] === "discovery" && (path.length === 1 || path[1] === "list")))
          return false
        return path.reduce<unknown>((value, key) => (isRecord(value) ? value[key] : undefined), local) !== undefined
      },
    ),
  }
}

function difference<Value extends Record<string, unknown>>(
  value: Value | undefined,
  previous: Readonly<Record<string, unknown>> | undefined,
): Partial<Value> | undefined {
  if (!value || !previous) return value
  const changed = { ...value }
  for (const key in value) {
    if (JSON.stringify(value[key]) === JSON.stringify(previous[key])) delete changed[key]
  }
  return Object.keys(changed).length ? changed : undefined
}
