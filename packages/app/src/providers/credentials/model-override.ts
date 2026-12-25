import type { ModelSourceSeed, ProviderDefinitionInfo, ProviderDefinitionSaveInput } from "@omnixa/client/promise"
import { ConfigProvider } from "@omnixa/schema/config/provider"
import { Option, Schema } from "effect"
import {
  type ModelOverrides,
  type ProviderProtocol,
  buildProtocolVariants,
  thinkingLevelsByProtocol,
  validThinkingLevelID,
  validateCustomProvider,
} from "./form"

export const commonModalities = ["text", "image", "audio", "video", "pdf"] as const

export const reasoningFieldPresets = ["reasoning", "reasoning_content", "reasoning_text"] as const

export const maxTokensFieldOptions = ["auto", "max_completion_tokens", "max_tokens"] as const

export type TriState = "auto" | "true" | "false"

type CompatibilityBoolKey =
  | "requireReasoning"
  | "requireFinishReason"
  | "requireAssistantAfterTool"
  | "supportsPromptCacheKey"
  | "supportsThinkingBlockBinding"
  | "supportsEffortUpdates"

export const compatibilityBoolKeys: readonly CompatibilityBoolKey[] = [
  "requireReasoning",
  "requireFinishReason",
  "requireAssistantAfterTool",
  "supportsPromptCacheKey",
  "supportsThinkingBlockBinding",
  "supportsEffortUpdates",
]

type StructuredCompatibility = {
  reasoningFieldMode: "auto" | (typeof reasoningFieldPresets)[number] | "custom"
  reasoningFieldCustom: string
  maxTokensField: (typeof maxTokensFieldOptions)[number]
  requireReasoning: TriState
  requireFinishReason: TriState
  requireAssistantAfterTool: TriState
  supportsPromptCacheKey: TriState
  supportsThinkingBlockBinding: TriState
  supportsEffortUpdates: TriState
}

type PriceTierRow = {
  id: string
  tierSize: string
  input: string
  output: string
  cacheRead: string
  cacheWrite: string
}

export type PriceTierError = {
  tierSize?: string
  input?: string
  output?: string
  cacheRead?: string
  cacheWrite?: string
}

type StructuredPriceDraft = {
  tiers: PriceTierRow[]
  explicitEmpty: boolean
  asArray: boolean
}

export type ModelOverrideDraft = {
  name: string
  family: string
  tools: "auto" | "supported" | "unsupported"
  input: string
  output: string
  context: string
  inputLimit: string
  outputLimit: string
  compatibility: StructuredCompatibility
  pricing: StructuredPriceDraft
  quoteValidFrom: string
  quoteValidUntil: string
  quoteReset: boolean
  thinkingMode: "auto" | "preserve" | "custom" | "hidden"
  thinkingLevels: string[]
  thinkingValues: Record<string, string>
  customLevelProtocols: Record<string, ProviderProtocol>
  preservedVariantCount: number
}

export type DefinitionModel = NonNullable<ProviderDefinitionInfo["definition"]["models"]>[string]

let tierSeq = 0

export const createPriceTierRow = (initial?: Partial<Omit<PriceTierRow, "id">>): PriceTierRow => ({
  id: `tier-${tierSeq++}`,
  tierSize: initial?.tierSize ?? "",
  input: initial?.input ?? "",
  output: initial?.output ?? "",
  cacheRead: initial?.cacheRead ?? "",
  cacheWrite: initial?.cacheWrite ?? "",
})

function emptyCompatibility(): StructuredCompatibility {
  return {
    reasoningFieldMode: "auto",
    reasoningFieldCustom: "",
    maxTokensField: "auto",
    requireReasoning: "auto",
    requireFinishReason: "auto",
    requireAssistantAfterTool: "auto",
    supportsPromptCacheKey: "auto",
    supportsThinkingBlockBinding: "auto",
    supportsEffortUpdates: "auto",
  }
}

const toTriState = (value: boolean | undefined): TriState => {
  if (value === undefined) return "auto"
  return value ? "true" : "false"
}

const fromTriState = (value: TriState): boolean | undefined => {
  if (value === "auto") return undefined
  return value === "true"
}

function parseCompatibility(json: string | undefined): StructuredCompatibility {
  const base = emptyCompatibility()
  if (!json?.trim()) return base
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(ConfigProvider.Model.fields.compatibility), {
    onExcessProperty: "error",
  })(json)
  if (Option.isNone(decoded) || !decoded.value) return base
  const value = decoded.value
  const reasoning = value.reasoningField
  const preset = reasoningFieldPresets.find((item) => item === reasoning)
  return {
    reasoningFieldMode: reasoning === undefined ? "auto" : (preset ?? "custom"),
    reasoningFieldCustom: reasoning !== undefined && !preset ? reasoning : "",
    maxTokensField: value.maxTokensField ?? "auto",
    requireReasoning: toTriState(value.requireReasoning),
    requireFinishReason: toTriState(value.requireFinishReason),
    requireAssistantAfterTool: toTriState(value.requireAssistantAfterTool),
    supportsPromptCacheKey: toTriState(value.supportsPromptCacheKey),
    supportsThinkingBlockBinding: toTriState(value.supportsThinkingBlockBinding),
    supportsEffortUpdates: toTriState(value.supportsEffortUpdates),
  }
}

function serializeCompatibility(draft: StructuredCompatibility): string {
  const result: Record<string, string | boolean> = {}
  const reasoning =
    draft.reasoningFieldMode === "auto"
      ? undefined
      : draft.reasoningFieldMode === "custom"
        ? draft.reasoningFieldCustom.trim() || undefined
        : draft.reasoningFieldMode
  if (reasoning !== undefined) result.reasoningField = reasoning
  if (draft.maxTokensField !== "auto") result.maxTokensField = draft.maxTokensField
  compatibilityBoolKeys.forEach((key) => {
    const value = fromTriState(draft[key])
    if (value !== undefined) result[key] = value
  })
  if (!Object.keys(result).length) return ""
  return JSON.stringify(result, null, 2)
}

function parseCostTiers(json: string | undefined): StructuredPriceDraft {
  if (!json?.trim()) return { tiers: [], explicitEmpty: false, asArray: false }
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(ConfigProvider.Model.fields.cost), {
    onExcessProperty: "error",
  })(json)
  if (Option.isNone(decoded) || !decoded.value) return { tiers: [], explicitEmpty: false, asArray: false }
  const raw = decoded.value
  if (!("input" in raw)) {
    if (raw.length === 0) return { tiers: [], explicitEmpty: true, asArray: true }
    return {
      explicitEmpty: false,
      asArray: true,
      tiers: raw.map((item) =>
        createPriceTierRow({
          tierSize: item.tier ? String(item.tier.size) : "",
          input: String(item.input),
          output: String(item.output),
          cacheRead: item.cache?.read !== undefined ? String(item.cache.read) : "",
          cacheWrite: item.cache?.write !== undefined ? String(item.cache.write) : "",
        }),
      ),
    }
  }
  return {
    explicitEmpty: false,
    asArray: false,
    tiers: [
      createPriceTierRow({
        tierSize: raw.tier ? String(raw.tier.size) : "",
        input: String(raw.input),
        output: String(raw.output),
        cacheRead: raw.cache?.read !== undefined ? String(raw.cache.read) : "",
        cacheWrite: raw.cache?.write !== undefined ? String(raw.cache.write) : "",
      }),
    ],
  }
}

export function validatePriceTiers(
  tiers: readonly PriceTierRow[],
  t: (key: string) => string,
): { valid: boolean; errors: PriceTierError[] } {
  const errors = tiers.map((tier) => {
    const err: PriceTierError = {}
    const inputNum = Number(tier.input.trim())
    const outputNum = Number(tier.output.trim())
    if (!tier.input.trim() || !Number.isFinite(inputNum) || inputNum < 0)
      err.input = t("provider.model.override.pricing.invalidNumber")
    if (!tier.output.trim() || !Number.isFinite(outputNum) || outputNum < 0)
      err.output = t("provider.model.override.pricing.invalidNumber")
    if (tier.cacheRead.trim()) {
      const readNum = Number(tier.cacheRead.trim())
      if (!Number.isFinite(readNum) || readNum < 0) err.cacheRead = t("provider.model.override.pricing.invalidNumber")
    }
    if (tier.cacheWrite.trim()) {
      const writeNum = Number(tier.cacheWrite.trim())
      if (!Number.isFinite(writeNum) || writeNum < 0)
        err.cacheWrite = t("provider.model.override.pricing.invalidNumber")
    }
    if (tier.tierSize.trim()) {
      const sizeNum = Number(tier.tierSize.trim())
      if (!Number.isInteger(sizeNum) || sizeNum <= 0)
        err.tierSize = t("provider.model.override.pricing.invalidTierSize")
    }
    return err
  })
  const valid = errors.every((entry) => Object.values(entry).every((message) => !message))
  return { valid, errors }
}

function serializeCostTiers(pricing: StructuredPriceDraft): string {
  if (!pricing.tiers.length) return pricing.explicitEmpty ? "[]" : ""
  const items = pricing.tiers.map((tier) => {
    const input = Number(tier.input.trim())
    const output = Number(tier.output.trim())
    const cacheRead = tier.cacheRead.trim() ? Number(tier.cacheRead.trim()) : undefined
    const cacheWrite = tier.cacheWrite.trim() ? Number(tier.cacheWrite.trim()) : undefined
    const cache =
      cacheRead !== undefined || cacheWrite !== undefined
        ? {
            ...(cacheRead !== undefined ? { read: cacheRead } : {}),
            ...(cacheWrite !== undefined ? { write: cacheWrite } : {}),
          }
        : undefined
    const tierSize = tier.tierSize.trim() ? Number(tier.tierSize.trim()) : undefined
    return {
      ...(tierSize !== undefined ? { tier: { type: "context" as const, size: tierSize } } : {}),
      input,
      output,
      ...(cache ? { cache } : {}),
    }
  })
  if (items.length === 1 && !items[0].tier && !pricing.asArray) return JSON.stringify(items[0], null, 2)
  return JSON.stringify(items, null, 2)
}

export function parseModalities(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
}

export function toggleModality(current: string, modality: string): string {
  const list = parseModalities(current)
  const exists = list.includes(modality)
  const next = exists ? list.filter((item) => item !== modality) : [...list, modality]
  return next.join(", ")
}

const matchesProtocolTemplate = (
  protocol: ProviderProtocol | undefined,
  variants: readonly NonNullable<DefinitionModel["variants"]>[number][],
): readonly string[] | undefined => {
  if (!protocol || variants.length === 0) return undefined

  if (
    variants.some((variant) => !validThinkingLevelID(variant.id)) ||
    new Set(variants.map((variant) => variant.id)).size !== variants.length
  )
    return undefined
  const ordered = buildProtocolVariants(
    protocol,
    variants.map((variant) => variant.id),
    protocol === "chat"
      ? Object.fromEntries(
          variants.flatMap((variant) =>
            typeof variant.settings?.reasoningEffort === "string" && variant.settings.reasoningEffort.trim()
              ? [[variant.id, variant.settings.reasoningEffort]]
              : [],
          ),
        )
      : undefined,
  )
  if (ordered.length !== variants.length) return undefined
  const byID = new Map(ordered.map((item) => [item.id, item]))
  for (const variant of variants) {
    const template = byID.get(variant.id)
    if (!template) return undefined
    if (variant.headers !== undefined || variant.body !== undefined) return undefined
    if (JSON.stringify(variant.settings ?? {}) !== JSON.stringify(template.settings)) return undefined
  }
  return variants.map((variant) => variant.id)
}

export function modelOverridesFromDefinition(
  model: DefinitionModel | undefined,
  protocol?: ProviderProtocol,
): ModelOverrides {
  if (!model) return { tools: "auto" }
  const thinking = (() => {
    if (model.variants === undefined && model.variantsMode === undefined) return { thinkingMode: "auto" as const }
    if (model.variants !== undefined && model.variantsMode !== "replace")
      return { thinkingMode: "preserve" as const, preservedVariantCount: model.variants.length }
    if (model.variantsMode === "replace" && model.variants !== undefined) {
      if (model.variants.length === 0) return { thinkingMode: "hidden" as const }
      const levels = matchesProtocolTemplate(protocol, model.variants)

      if (levels && protocol)
        return {
          thinkingMode: "custom" as const,
          thinkingLevels: [...levels],
          customLevelProtocols: Object.fromEntries(
            levels.filter((id) => !thinkingLevelsByProtocol[protocol].includes(id)).map((id) => [id, protocol]),
          ),
          thinkingValues:
            protocol === "chat"
              ? Object.fromEntries(
                  model.variants.flatMap((variant) =>
                    typeof variant.settings?.reasoningEffort === "string"
                      ? [[variant.id, variant.settings.reasoningEffort]]
                      : [],
                  ),
                )
              : {},
          preservedVariantCount: model.variants.length,
        }
      return { thinkingMode: "preserve" as const, preservedVariantCount: model.variants.length }
    }
    return { thinkingMode: "auto" as const }
  })()
  return {
    ...thinking,
    family: model.family ?? "",
    tools: model.capabilities?.tools === undefined ? "auto" : model.capabilities.tools ? "supported" : "unsupported",
    input: model.capabilities?.input?.join(", ") ?? "",
    output: model.capabilities?.output?.join(", ") ?? "",
    context: model.limit?.context?.toString() ?? "",
    inputLimit: model.limit?.input?.toString() ?? "",
    outputLimit: model.limit?.output?.toString() ?? "",
    compatibility: model.compatibility ? JSON.stringify(model.compatibility, null, 2) : "",
    cost:
      model.quote && model.quote.status !== "unknown"
        ? JSON.stringify(model.quote.prices, null, 2)
        : model.cost
          ? JSON.stringify(model.cost, null, 2)
          : "",
    quoteValidFrom:
      model.quote && model.quote.status !== "unknown" && model.quote.validFrom !== undefined
        ? new Date(model.quote.validFrom).toISOString()
        : "",
    quoteValidUntil:
      model.quote && model.quote.status !== "unknown" && model.quote.validUntil !== undefined
        ? new Date(model.quote.validUntil).toISOString()
        : "",
  }
}

export function createModelOverrideDraft(name: string, overrides?: ModelOverrides): ModelOverrideDraft {
  return {
    name,
    family: overrides?.family ?? "",
    tools: overrides?.tools ?? "auto",
    input: overrides?.input ?? "",
    output: overrides?.output ?? "",
    context: overrides?.context ?? "",
    inputLimit: overrides?.inputLimit ?? "",
    outputLimit: overrides?.outputLimit ?? "",
    compatibility: parseCompatibility(overrides?.compatibility),
    pricing: parseCostTiers(overrides?.cost),
    quoteValidFrom: overrides?.quoteValidFrom ?? "",
    quoteValidUntil: overrides?.quoteValidUntil ?? "",
    quoteReset: overrides?.quoteReset ?? false,
    thinkingMode: overrides?.thinkingMode ?? "auto",
    thinkingLevels: [...(overrides?.thinkingLevels ?? [])],
    thinkingValues: { ...overrides?.thinkingValues },
    customLevelProtocols: { ...overrides?.customLevelProtocols },
    preservedVariantCount: overrides?.preservedVariantCount ?? 0,
  }
}

export function toModelOverrides(draft: ModelOverrideDraft) {
  return {
    name: draft.name,
    overrides: {
      family: draft.family,
      tools: draft.tools,
      input: draft.input,
      output: draft.output,
      context: draft.context,
      inputLimit: draft.inputLimit,
      outputLimit: draft.outputLimit,
      compatibility: serializeCompatibility(draft.compatibility),
      cost: serializeCostTiers(draft.pricing),
      quoteValidFrom: draft.quoteValidFrom,
      quoteValidUntil: draft.quoteValidUntil,
      quoteReset: draft.quoteReset,
      thinkingMode: draft.thinkingMode,
      thinkingLevels: [...draft.thinkingLevels],
      thinkingValues: { ...draft.thinkingValues },
      customLevelProtocols: { ...draft.customLevelProtocols },
      preservedVariantCount: draft.preservedVariantCount,
    } satisfies ModelOverrides,
  }
}

export function emptyModelOverrideDraft(): ModelOverrideDraft {
  return {
    name: "",
    family: "",
    tools: "auto",
    input: "",
    output: "",
    context: "",
    inputLimit: "",
    outputLimit: "",
    compatibility: emptyCompatibility(),
    pricing: { tiers: [], explicitEmpty: false, asArray: false },
    quoteValidFrom: "",
    quoteValidUntil: "",
    quoteReset: true,
    thinkingMode: "auto",
    thinkingLevels: [],
    thinkingValues: {},
    customLevelProtocols: {},
    preservedVariantCount: 0,
  }
}

export function countModelOverrides(name: string, overrides?: ModelOverrides): number {
  let count = 0
  if (name.trim()) count++
  if (!overrides) return count
  if (overrides.family?.trim()) count++
  if (overrides.tools && overrides.tools !== "auto") count++
  if (overrides.input?.trim()) count++
  if (overrides.output?.trim()) count++
  if (overrides.context?.trim()) count++
  if (overrides.inputLimit?.trim()) count++
  if (overrides.outputLimit?.trim()) count++
  if (overrides.compatibility?.trim()) count++
  if (overrides.cost?.trim()) count++
  if (overrides.quoteValidFrom?.trim()) count++
  if (overrides.quoteValidUntil?.trim()) count++
  if (overrides.thinkingMode && overrides.thinkingMode !== "auto") count++
  return count
}

export type ModelOverrideFieldErrors = {
  context?: string
  inputLimit?: string
  outputLimit?: string
  quoteValidFrom?: string
  quoteValidUntil?: string
  thinking?: string
}

/** Validates a model override draft using validateCustomProvider so draft and persisted flows share one quote/override owner. */
export function validateModelOverrideDraft(input: {
  readonly modelID: string
  readonly draft: ModelOverrideDraft
  readonly original?: DefinitionModel
  readonly seed?: ModelSourceSeed
  readonly protocol?: ProviderProtocol
  readonly t: (key: string) => string
}): {
  readonly valid: boolean
  readonly fieldErrors: ModelOverrideFieldErrors
  readonly priceErrors: PriceTierError[]
} {
  const pricing = validatePriceTiers(input.draft.pricing.tiers, input.t)
  const serialized = toModelOverrides(input.draft)
  const effectiveID = input.modelID.trim() || "draft-model"
  const seed = input.seed ?? input.original?.seed
  const output = validateCustomProvider({
    form: {
      providerID: "draft-provider",
      name: "Draft Provider",
      baseURL: "",
      protocol: undefined,
      credentialAction: "keep",
      credentialID: "",
      apiKey: "",
      headers: [],
      models: [
        {
          row: "single",
          configID: effectiveID,
          id: input.original?.modelID ?? effectiveID,
          name: serialized.name,
          seed,
          seedModelID: input.original?.modelID ?? effectiveID,
          overrides: serialized.overrides,
          err: {},
        },
      ],
      err: {},
    },
    protocol: input.protocol,
    t: input.t,
    existingProviderIDs: new Set(["draft-provider"]),
    editingProviderID: "draft-provider",
    definition: {
      models: input.original ? { [effectiveID]: input.original } : undefined,
    },
    redactedPaths: [],
  })
  const modelErr = output.models[0] ?? {}
  const fieldErrors: ModelOverrideFieldErrors = {
    context: modelErr.context,
    inputLimit: modelErr.inputLimit,
    outputLimit: modelErr.outputLimit,
    quoteValidFrom: modelErr.quoteValidFrom,
    quoteValidUntil: modelErr.quoteValidUntil,
    thinking: modelErr.thinking,
  }
  return {
    valid: pricing.valid && Boolean(output.result),
    fieldErrors,
    priceErrors: pricing.errors,
  }
}

/** Builds a minimal single-model patch reusing validateCustomProvider's exact unset/quote/seed semantics. */
export function buildSingleModelOverridePatch(input: {
  readonly info: ProviderDefinitionInfo
  readonly modelID: string
  readonly draft: ModelOverrideDraft
  readonly protocol?: ProviderProtocol
  readonly t: (key: string) => string
}): {
  readonly patch?: ProviderDefinitionSaveInput["patch"]
  readonly fieldErrors: ModelOverrideFieldErrors
  readonly priceErrors: PriceTierError[]
} {
  const pricing = validatePriceTiers(input.draft.pricing.tiers, input.t)
  const serialized = toModelOverrides(input.draft)
  const original = input.info.definition.models?.[input.modelID]
  const output = validateCustomProvider({
    form: {
      providerID: input.info.providerID,
      name: input.info.definition.name ?? input.info.providerID,
      baseURL: "",
      protocol: undefined,
      credentialAction: "keep",
      credentialID: "",
      apiKey: "",
      headers: [],
      models: [
        {
          row: "single",
          configID: input.modelID,
          id: original?.modelID ?? input.modelID,
          name: serialized.name,
          seed: original?.seed,
          seedModelID: original?.modelID ?? input.modelID,
          overrides: serialized.overrides,
          err: {},
        },
      ],
      err: {},
    },
    protocol: input.protocol,
    t: input.t,
    existingProviderIDs: new Set([input.info.providerID]),
    editingProviderID: input.info.providerID,
    definition: {
      models: original ? { [input.modelID]: original } : undefined,
    },
    redactedPaths: [],
  })
  const modelErr = output.models[0] ?? {}
  const fieldErrors = {
    context: modelErr.context,
    inputLimit: modelErr.inputLimit,
    outputLimit: modelErr.outputLimit,
    quoteValidFrom: modelErr.quoteValidFrom,
    quoteValidUntil: modelErr.quoteValidUntil,
    thinking: modelErr.thinking,
  }
  if (!pricing.valid || !output.result) return { fieldErrors, priceErrors: pricing.errors }
  const modelSet = output.result.definition.models?.[input.modelID]
  return {
    fieldErrors,
    priceErrors: pricing.errors,
    patch: {
      set: modelSet ? { models: { [input.modelID]: modelSet } } : undefined,
      unset: output.result.unset.length ? output.result.unset : undefined,
    },
  }
}
