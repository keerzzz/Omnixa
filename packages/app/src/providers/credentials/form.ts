import type { ModelSourceSeed, ProviderDefinitionInfo, ProviderDefinitionSaveInput } from "@omnixa/client/promise"
import { ConfigProvider } from "@omnixa/schema/config/provider"
import { Option, Schema } from "effect"

const PROVIDER_ID = /^[a-z0-9][a-z0-9-_]*$/

export const providerProtocols = ["chat", "responses", "messages", "google"] as const

export type ProviderProtocol = (typeof providerProtocols)[number]

const providerPackages = {
  chat: "@omnixa/ai/providers/openai-compatible",
  responses: "@omnixa/ai/providers/openai-compatible/responses",
  messages: "@omnixa/ai/providers/anthropic-compatible",
  google: "@omnixa/ai/providers/google",
} as const

const editableProviderPackages: ReadonlySet<string> = new Set([
  ...Object.values(providerPackages),
  "@omnixa/ai/providers/openai-compatible-responses",
])

const packageProtocols: Readonly<Record<string, ProviderProtocol>> = {
  "@omnixa/ai/providers/openai-compatible": "chat",
  "@omnixa/ai/providers/openai-compatible/responses": "responses",
  "@omnixa/ai/providers/openai-compatible-responses": "responses",
  "@omnixa/ai/providers/anthropic-compatible": "messages",
  "@omnixa/ai/providers/google": "google",
  "@omnixa/ai/providers/openai": "responses",
  "@omnixa/ai/providers/openai/chat": "chat",
  "@omnixa/ai/providers/openai/responses": "responses",
  "@omnixa/ai/providers/anthropic": "messages",
  "@omnixa/ai/providers/google/interactions": "google",
}

/** Maps a built-in provider package to the protocol template it uses, when one of the four editable protocols applies. */
export function protocolFromPackage(packageName: string | undefined): ProviderProtocol | undefined {
  if (!packageName) return undefined
  return packageProtocols[packageName]
}

/** Maps only the packages a custom provider dialog can author and edit. */
export function editableProtocolFromPackage(packageName: string | undefined): ProviderProtocol | undefined {
  if (!packageName || !editableProviderPackages.has(packageName)) return undefined
  return packageProtocols[packageName]
}

type BaseURLSuggestion = {
  readonly suggested: string
  readonly reason: "endpoint-suffix" | "trailing-slash" | "missing-v1" | "protocol-switch"
  readonly inferredProtocol?: ProviderProtocol
}

type BuiltinProviderMatch = {
  readonly id: string
  readonly name: string
}

const protocolEndpointSuffixes: Record<ProviderProtocol, readonly string[]> = {
  chat: ["/chat/completions", "/models"],
  responses: ["/responses", "/chat/completions", "/models"],
  messages: ["/messages", "/models"],
  google: ["/models"],
}

const builtinProviderHosts: Readonly<Record<string, string>> = {
  "api.openai.com": "openai",
  "api.anthropic.com": "anthropic",
  "generativelanguage.googleapis.com": "google",
  "openrouter.ai": "openrouter",
  "api.deepseek.com": "deepseek",
  "api.groq.com": "groq",
  "api.mistral.ai": "mistral",
  "api.x.ai": "xai",
  "api.perplexity.ai": "perplexity",
  "api.together.xyz": "togetherai",
  "api.fireworks.ai": "fireworks-ai",
  "ai-gateway.vercel.sh": "vercel",
  "api.moonshot.ai": "moonshotai",
  "api.moonshot.cn": "moonshotai",
  "dashscope.aliyuncs.com": "alibaba",
  "open.bigmodel.cn": "zhipuai",
}

function inferProtocolFromPath(pathname: string): ProviderProtocol | undefined {
  const lower = pathname.toLowerCase()
  if (
    lower.includes("/v1beta") ||
    lower.includes(":streamgeneratecontent") ||
    lower.includes(":generatecontent") ||
    lower.endsWith("/gemini") ||
    lower.includes("/gemini/")
  )
    return "google"
  const trimmed = lower.replace(/\/+$/, "")
  if (trimmed.endsWith("/responses")) return "responses"
  if (trimmed.endsWith("/chat/completions")) return "chat"
  if (trimmed.endsWith("/messages") || trimmed.endsWith("/anthropic")) return "messages"
  return undefined
}

const protocolSwitch = (
  protocol: ProviderProtocol | undefined,
  inferred: ProviderProtocol | undefined,
): { readonly inferredProtocol?: ProviderProtocol } =>
  inferred !== undefined && inferred !== protocol ? { inferredProtocol: inferred } : {}

/** Suggests a cleaner Base URL without mutating user input automatically. */
export function suggestBaseURLNormalization(
  rawURL: string,
  protocol: ProviderProtocol | undefined,
): BaseURLSuggestion | undefined {
  const trimmed = rawURL.trim()
  if (!trimmed || !/^https?:\/\//i.test(trimmed) || !URL.canParse(trimmed)) return undefined
  const parsed = new URL(trimmed)
  if (parsed.search || parsed.hash) return undefined

  const pathname = parsed.pathname
  const withoutTrailing = pathname.replace(/\/+$/, "")
  const inferred = inferProtocolFromPath(pathname)
  const googleModelEndpoint = withoutTrailing.match(/^(.*?)\/models\/[^/]+:(?:streamGenerateContent|generateContent)$/i)
  if (googleModelEndpoint) {
    const base = googleModelEndpoint[1] || "/v1beta"
    const suggested = parsed.origin + base
    if (suggested !== trimmed)
      return { suggested, reason: "endpoint-suffix", ...protocolSwitch(protocol, inferred ?? "google") }
  }
  const allSuffixes = ["/chat/completions", "/responses", "/messages", "/models"]
  const suffixes = inferred
    ? [...protocolEndpointSuffixes[inferred], ...allSuffixes]
    : protocol
      ? [...protocolEndpointSuffixes[protocol], ...allSuffixes]
      : allSuffixes
  const uniqueSuffixes = Array.from(new Set(suffixes)).toSorted((left, right) => right.length - left.length)
  const matchedSuffix = uniqueSuffixes.find((suffix) => withoutTrailing.toLowerCase().endsWith(suffix))
  if (matchedSuffix) {
    const stripped = withoutTrailing.slice(0, withoutTrailing.length - matchedSuffix.length) || "/v1"
    const suggested = parsed.origin + stripped
    if (suggested !== trimmed) return { suggested, reason: "endpoint-suffix", ...protocolSwitch(protocol, inferred) }
  }

  if (pathname === "" || pathname === "/") {
    const base = protocol === "google" ? "/v1beta" : "/v1"
    return { suggested: parsed.origin + base, reason: "missing-v1", ...protocolSwitch(protocol, inferred) }
  }

  if (pathname.endsWith("/")) {
    const suggested = parsed.origin + withoutTrailing
    return suggested !== trimmed
      ? { suggested, reason: "trailing-slash", ...protocolSwitch(protocol, inferred) }
      : undefined
  }

  if (inferred !== undefined && inferred !== protocol)
    return { suggested: parsed.origin + withoutTrailing, reason: "protocol-switch", inferredProtocol: inferred }

  return undefined
}

/** Detects whether a Base URL matches an available built-in provider without silently rewriting. */
export function detectBuiltinProviderMatch(
  rawURL: string,
  available: ReadonlyArray<{ readonly id: string; readonly name: string }>,
): BuiltinProviderMatch | undefined {
  const trimmed = rawURL.trim()
  if (!trimmed || !/^https?:\/\//i.test(trimmed) || !URL.canParse(trimmed)) return undefined
  const hostname = new URL(trimmed).hostname.toLowerCase()
  const providerID = builtinProviderHosts[hostname]
  if (!providerID) return undefined
  const match = available.find((item) => item.id === providerID)
  if (!match) return undefined
  return { id: match.id, name: match.name }
}

type Translator = (key: string, vars?: Record<string, string | number | boolean>) => string

type ModelErr = {
  id?: string
  name?: string
  context?: string
  inputLimit?: string
  outputLimit?: string
  compatibility?: string
  cost?: string
  quoteValidFrom?: string
  quoteValidUntil?: string
  thinking?: string
}

export type ModelOverrides = {
  family?: string
  tools?: "auto" | "supported" | "unsupported"
  input?: string
  output?: string
  context?: string
  inputLimit?: string
  outputLimit?: string
  compatibility?: string
  cost?: string
  quoteValidFrom?: string
  quoteValidUntil?: string
  quoteReset?: boolean
  thinkingMode?: "auto" | "preserve" | "custom" | "hidden"
  thinkingLevels?: readonly string[]
  thinkingValues?: Readonly<Record<string, string>>
  customLevelProtocols?: Readonly<Record<string, ProviderProtocol>>
  preservedVariantCount?: number
}

const standardLevels = ["none", "minimal", "low", "medium", "high", "xhigh", "max"]

export const thinkingLevelsByProtocol: Record<ProviderProtocol, readonly string[]> = {
  chat: ["none", "low", "medium", "high", "xhigh", "max"],
  responses: ["none", "minimal", "low", "medium", "high", "xhigh"],
  messages: ["none", "low", "medium", "high", "xhigh", "max"],
  google: ["none", "minimal", "low", "medium", "high"],
}

export const defaultThinkingLevelsByProtocol: Record<ProviderProtocol, readonly string[]> = {
  chat: ["low", "medium", "high"],
  responses: ["none", "minimal", "low", "medium", "high", "xhigh"],
  messages: ["low", "medium", "high", "xhigh", "max"],
  google: ["low", "medium", "high"],
}

// The model reference uses # as a delimiter and the picker reserves default for automatic selection.
export function validThinkingLevelID(id: string) {
  return id.length > 0 && !/[\s#]/u.test(id) && id !== "default" && !Object.hasOwn(Object.prototype, id)
}

export function orderedThinkingLevels(levels: readonly string[]) {
  return [...standardLevels.filter((id) => levels.includes(id)), ...levels.filter((id) => !standardLevels.includes(id))]
}

export function validateThinkingLevels(
  protocol: ProviderProtocol | undefined,
  levels: readonly string[],
  values: Readonly<Record<string, string>> | undefined,
  t: Translator,
  customLevelProtocols?: ModelOverrides["customLevelProtocols"],
) {
  if (!levels.length) return t("provider.thinking.levels.empty")

  if (!levels.every(validThinkingLevelID)) return t("provider.thinking.levels.invalid")

  if (new Set(levels).size !== levels.length) return t("provider.thinking.levels.unique")

  if (
    !protocol ||
    levels.some(
      (level) => !thinkingLevelsByProtocol[protocol].includes(level) && customLevelProtocols?.[level] !== protocol,
    )
  )
    return t("provider.thinking.levels.incompatible")

  if (levels.some((level) => values?.[level] !== undefined && !values[level].trim()))
    return t("provider.thinking.values.empty")

  if (protocol !== "chat" && levels.some((level) => values?.[level] !== undefined && values[level] !== level))
    return t("provider.thinking.values.incompatible")

  return undefined
}

type ProtocolVariantSettings = NonNullable<
  NonNullable<NonNullable<ProviderDefinitionSaveInput["patch"]["set"]>["models"]>[string]["variants"]
>[number]["settings"]

type ProtocolVariant = {
  readonly id: string
  readonly settings: ProtocolVariantSettings
}

/** Builds validated protocol-template variants in low-to-high effort order. */
export function buildProtocolVariants(
  protocol: ProviderProtocol | undefined,
  levels: readonly string[],
  values?: Readonly<Record<string, string>>,
): readonly ProtocolVariant[] {
  if (!protocol) return []

  return orderedThinkingLevels(levels).map((id): ProtocolVariant => {
    if (protocol === "chat") return { id, settings: { reasoningEffort: values?.[id]?.trim() ?? id } }
    if (protocol === "responses")
      return {
        id,
        settings: {
          reasoningEffort: id,
          reasoningSummary: "auto",
          include: ["reasoning.encrypted_content"],
        },
      }
    if (protocol === "messages")
      return id === "none"
        ? { id, settings: { thinking: { type: "disabled" } } }
        : { id, settings: { thinking: { type: "adaptive", display: "summarized" }, effort: id } }
    return id === "none"
      ? { id, settings: { thinkingConfig: { includeThoughts: false, thinkingBudget: 0 } } }
      : { id, settings: { thinkingConfig: { includeThoughts: true, thinkingLevel: id } } }
  })
}

type HeaderErr = {
  key?: string
  value?: string
}

export type ModelRow = {
  row: string
  id: string
  name: string
  configID?: string
  seed?: ModelSourceSeed
  seedModelID?: string
  seedState?: "draft" | "missing"
  overrides?: ModelOverrides
  err: ModelErr
}

type HeaderRow = {
  row: string
  key: string
  value: string
  configKey?: string
  redacted?: boolean
  err: HeaderErr
}

export type FormState = {
  providerID: string
  name: string
  baseURL: string
  protocol: ProviderProtocol | undefined
  credentialAction: "keep" | "use" | "create"
  credentialID: string
  credentialLabel?: string
  envNames?: string
  apiKey: string
  models: ModelRow[]
  headers: HeaderRow[]
  discovery?: {
    enabled: boolean
    autoSync: boolean
    listURL: string
    listProtocol: "auto" | "openai" | "anthropic" | "google"
  }
  err: {
    providerID?: string
    name?: string
    baseURL?: string
    credentialID?: string
    apiKey?: string
    discoveryURL?: string
  }
}

type ValidateArgs = {
  intent?: "preview"
  form: FormState
  protocol?: ProviderProtocol
  t: Translator
  existingProviderIDs: Set<string>
  editingProviderID?: string
  addingKey?: boolean
  definition?: ProviderDefinitionInfo["definition"]
  redactedPaths?: ReadonlyArray<ReadonlyArray<string>>
}

type FormDefinition = {
  -readonly [Key in keyof NonNullable<ProviderDefinitionSaveInput["patch"]["set"]>]: NonNullable<
    ProviderDefinitionSaveInput["patch"]["set"]
  >[Key]
}

type FormModel = {
  -readonly [Key in keyof NonNullable<FormDefinition["models"]>[string]]: NonNullable<
    FormDefinition["models"]
  >[string][Key]
}

/** New definitions only. A user-authored ID and all saved references stay stable. */
export function suggestProviderID(name: string, url: string, used: ReadonlySet<string>) {
  const slug = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
  const base = slug(name) || (URL.canParse(url) ? slug(new URL(url).hostname) : "")
  if (!base || !used.has(base)) return base
  let n = 2
  while (used.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

export function validateCustomProvider(input: ValidateArgs) {
  const baseURL = input.form.baseURL.trim()
  const derivedName =
    !input.form.name.trim() && !input.editingProviderID && URL.canParse(baseURL) ? new URL(baseURL).hostname : ""
  const name = input.form.name.trim() || derivedName
  const providerID =
    input.form.providerID.trim() || (derivedName ? suggestProviderID(name, baseURL, input.existingProviderIDs) : "")
  const apiKey = input.form.apiKey.trim()

  const env = apiKey.match(/^\{env:([^}]+)\}$/)?.[1]?.trim()
  const key = input.form.credentialAction === "create" && apiKey && !env ? apiKey : undefined
  const envNames = input.form.envNames
    ?.split(",")
    .map((name) => name.trim())
    .filter(Boolean)

  const idError = !providerID
    ? input.t("provider.custom.error.providerID.required")
    : !PROVIDER_ID.test(providerID)
      ? input.t("provider.custom.error.providerID.format")
      : undefined

  const nameError = !name && input.intent !== "preview" ? input.t("provider.custom.error.name.required") : undefined

  const urlError =
    !baseURL && (input.form.protocol !== undefined || !input.editingProviderID)
      ? input.t("provider.custom.error.baseURL.required")
      : baseURL && !/^https?:\/\//.test(baseURL)
        ? input.t("provider.custom.error.baseURL.format")
        : undefined

  const existsError = idError
    ? undefined
    : input.existingProviderIDs.has(providerID) && input.editingProviderID !== providerID
      ? input.t("provider.custom.error.providerID.exists")
      : undefined

  const requiredKey = input.addingKey && !key ? input.t("provider.connect.apiKey.required") : undefined
  const credentialError =
    input.form.credentialAction === "use" && !input.form.credentialID
      ? input.t("provider.custom.error.credential.required")
      : undefined

  const listURL = input.form.discovery?.listURL.trim()

  const discoveryURL =
    listURL && !/^https?:\/\//.test(listURL) ? input.t("provider.custom.error.baseURL.format") : undefined

  const seenModels = new Set<string>()

  const parsedModels = input.form.models.map((m) => {
    if (input.intent === "preview") return { err: {}, definition: {}, unset: [] }

    const id = m.id.trim()
    const catalogID = m.configID ?? id

    const idError = !id
      ? input.t("provider.custom.error.required")
      : seenModels.has(catalogID)
        ? input.t("provider.custom.error.duplicate")
        : (() => {
            seenModels.add(catalogID)

            return undefined
          })()

    const original = input.definition?.models?.[catalogID]
    const definition: FormModel = {}
    const nameError = /^https?:\/\//i.test(m.name.trim()) ? input.t("provider.custom.error.modelName.url") : undefined
    const err: ModelErr = { id: idError, name: nameError }
    const overrides = m.overrides

    const limits = [
      { field: "context", key: "context" },
      { field: "inputLimit", key: "input" },
      { field: "outputLimit", key: "output" },
    ] as const

    const limit = Object.fromEntries(
      limits.flatMap(({ field, key }) => {
        const value = overrides?.[field]?.trim()

        if (!value) return []
        const number = Number(value)

        if (!Number.isInteger(number)) {
          err[field] = input.t("provider.model.override.invalidLimit")

          return []
        }

        return [[key, number]]
      }),
    )

    if (m.name.trim()) definition.name = m.name.trim()

    if ((m.configID && (m.configID !== id || original?.modelID !== undefined)) || m.seed) definition.modelID = id

    if (m.seed && (m.seedModelID === undefined || m.seedModelID === id)) definition.seed = m.seed

    if (overrides?.family?.trim()) definition.family = overrides.family.trim()

    if (overrides?.tools && overrides.tools !== "auto")
      definition.capabilities = { tools: overrides.tools === "supported" }

    if (overrides?.input?.trim())
      definition.capabilities = {
        ...definition.capabilities,
        input: overrides.input
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
      }

    if (overrides?.output?.trim())
      definition.capabilities = {
        ...definition.capabilities,
        output: overrides.output
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
      }

    if (Object.keys(limit).length) definition.limit = limit

    if (overrides?.compatibility?.trim()) {
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(ConfigProvider.Model.fields.compatibility), {
        onExcessProperty: "error",
      })(overrides.compatibility)

      if (Option.isNone(decoded)) err.compatibility = input.t("provider.model.override.invalidCompatibility")

      if (Option.isSome(decoded)) definition.compatibility = decoded.value
    }

    if (overrides?.cost?.trim()) {
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(ConfigProvider.Model.fields.cost), {
        onExcessProperty: "error",
      })(overrides.cost)

      if (Option.isNone(decoded)) err.cost = input.t("provider.model.override.invalidCost")

      if (Option.isSome(decoded)) definition.cost = decoded.value
    }

    const quoteSource = original?.quote ?? m.seed?.metadata.quote
    const quote = quoteSource?.status === "unknown" ? undefined : quoteSource
    const originalPrices =
      original?.quote && original.quote.status !== "unknown" ? original.quote.prices : original?.cost
    const costChanged =
      overrides?.cost !== undefined &&
      overrides.cost.trim() !== (originalPrices ? JSON.stringify(originalPrices, null, 2) : "").trim()

    const dates = (
      [
        { field: "quoteValidFrom", key: "validFrom" },
        { field: "quoteValidUntil", key: "validUntil" },
      ] as const
    ).map((entry) => {
      const text = overrides?.[entry.field]

      if (text === undefined)
        return {
          ...entry,
          value: original?.quote && original.quote.status !== "unknown" ? original.quote[entry.key] : undefined,
        }

      if (!text.trim()) return { ...entry, value: undefined }

      const value = Date.parse(text)

      if (!Number.isFinite(value)) err[entry.field] = input.t("provider.model.override.invalidQuoteDate")

      return { ...entry, value: Number.isFinite(value) ? value : undefined }
    })

    const hasDates = dates.some((date) => date.value !== undefined)
    const clearQuote =
      overrides?.quoteReset || (original?.quote !== undefined && costChanged && !overrides?.cost?.trim() && !hasDates)

    const editQuote =
      hasDates ||
      (original?.quote !== undefined && costChanged) ||
      dates.some((date) => overrides?.[date.field] !== undefined && quote?.[date.key] !== undefined)

    if (!clearQuote && editQuote) {
      const priced = original?.quote?.status === "unknown" && !costChanged ? undefined : definition.cost

      const prices = priced
        ? (Array.isArray(priced) ? priced : [priced]).map((cost) => ({
            ...cost,
            cache: { read: cost.cache?.read ?? 0, write: cost.cache?.write ?? 0 },
          }))
        : quote?.prices

      if (prices) {
        definition.quote = {
          ...(!costChanged ? quote : undefined),
          status:
            prices.length === 0
              ? (quote?.status ?? "known")
              : prices.every(
                    (price) =>
                      price.input === 0 && price.output === 0 && price.cache.read === 0 && price.cache.write === 0,
                  )
                ? "free"
                : "known",
          prices,
          validFrom: dates[0].value,
          validUntil: dates[1].value,
        }
        delete definition.cost
      }

      if (!prices)
        dates
          .filter((date) => date.value !== undefined)
          .forEach((date) => {
            err[date.field] = input.t("provider.model.override.quoteNeedsPrice")
          })
    }

    // Core's leaf patch merges plain objects recursively; promote single-object cost to an array
    // when removing optional subfields so the entire cost value is replaced atomically.
    const nextCost = definition.cost
    const prevCost = original?.cost
    if (nextCost && "input" in nextCost && prevCost && "input" in prevCost) {
      const removedCostSubfield =
        (prevCost.tier !== undefined && nextCost.tier === undefined) ||
        (prevCost.cache !== undefined && nextCost.cache === undefined) ||
        (prevCost.cache?.read !== undefined && nextCost.cache?.read === undefined) ||
        (prevCost.cache?.write !== undefined && nextCost.cache?.write === undefined)
      if (removedCostSubfield) definition.cost = [nextCost]
    }

    const thinkingMode = overrides?.thinkingMode
    if (thinkingMode === "hidden") {
      definition.variants = []
      definition.variantsMode = "replace"
    } else if (thinkingMode === "custom") {
      const protocol = input.protocol ?? input.form.protocol
      const levels = overrides?.thinkingLevels ?? []
      const values = overrides?.thinkingValues
      err.thinking = validateThinkingLevels(protocol, levels, values, input.t, overrides?.customLevelProtocols)
      if (!err.thinking) {
        const variants = buildProtocolVariants(protocol, levels, values)
        definition.variants = variants.map((variant) => ({ id: variant.id, settings: variant.settings }))
        definition.variantsMode = "replace"
      }
    }

    const clearThinking =
      thinkingMode === "auto" && (original?.variants !== undefined || original?.variantsMode !== undefined)

    const unset: NonNullable<ProviderDefinitionSaveInput["patch"]["unset"]> = [
      ...(clearThinking
        ? ([
            ["models", catalogID, "variants"],
            ["models", catalogID, "variantsMode"],
          ] as const)
        : []),
      ...(!m.name.trim() && original?.name !== undefined ? [["models", catalogID, "name"] as const] : []),
      ...(overrides?.family !== undefined && !overrides.family.trim() && original?.family !== undefined
        ? [["models", catalogID, "family"] as const]
        : []),
      ...(overrides?.tools === "auto" && original?.capabilities?.tools !== undefined
        ? [["models", catalogID, "capabilities", "tools"] as const]
        : []),
      ...(["input", "output"] as const).flatMap((key) =>
        overrides?.[key] !== undefined && !overrides[key]?.trim() && original?.capabilities?.[key] !== undefined
          ? [["models", catalogID, "capabilities", key] as const]
          : [],
      ),
      ...limits.flatMap(({ field, key }) =>
        overrides?.[field] !== undefined && !overrides[field]?.trim() && original?.limit?.[key] !== undefined
          ? [["models", catalogID, "limit", key] as const]
          : [],
      ),
      ...(["compatibility", "cost"] as const).flatMap((key) =>
        overrides?.[key] !== undefined && !overrides[key]?.trim() && original?.[key] !== undefined
          ? [["models", catalogID, key] as const]
          : [],
      ),
      ...(definition.compatibility && original?.compatibility
        ? Object.keys(original.compatibility).flatMap((key) =>
            key in (definition.compatibility ?? {}) ? [] : [["models", catalogID, "compatibility", key] as const],
          )
        : []),
      ...(clearQuote && original?.quote !== undefined ? [["models", catalogID, "quote"] as const] : []),
      ...(definition.quote && original?.cost !== undefined ? [["models", catalogID, "cost"] as const] : []),
      ...(!clearQuote
        ? dates.flatMap((date) =>
            overrides?.[date.field] !== undefined &&
            !overrides[date.field]?.trim() &&
            original?.quote &&
            original.quote.status !== "unknown" &&
            original.quote[date.key] !== undefined
              ? [["models", catalogID, "quote", date.key] as const]
              : [],
          )
        : []),
      ...(definition.quote && costChanged && original?.quote && original.quote.status !== "unknown"
        ? (["source", "observedAt"] as const).flatMap((field) =>
            original.quote && original.quote.status !== "unknown" && original.quote[field] !== undefined
              ? [["models", catalogID, "quote", field] as const]
              : [],
          )
        : []),
      ...(original?.seed && m.seedModelID !== undefined && m.seedModelID !== id
        ? [["models", catalogID, "seed"] as const]
        : []),
    ]

    return { err, definition, unset }
  })

  const models = parsedModels.map((m) => m.err)
  const modelsValid =
    (input.intent === "preview" || (input.editingProviderID && !input.addingKey) || models.length > 0) &&
    models.every((m) => Object.values(m).every((error) => !error))

  const modelConfig = Object.fromEntries(
    input.intent === "preview"
      ? []
      : input.form.models.flatMap((model, index) =>
          model.id.trim() ? [[model.configID ?? model.id.trim(), parsedModels[index].definition]] : [],
        ),
  )

  const seenHeaders = new Set<string>()

  const headers = input.form.headers.map((h) => {
    const key = h.key.trim()
    const value = h.value.trim()

    if (!key && !value) return {}

    const keyError = !key
      ? input.t("provider.custom.error.required")
      : seenHeaders.has(key.toLowerCase())
        ? input.t("provider.custom.error.duplicate")
        : (() => {
            seenHeaders.add(key.toLowerCase())

            return undefined
          })()

    const valueError =
      !value && !(h.redacted && key === h.configKey) ? input.t("provider.custom.error.required") : undefined

    return { key: keyError, value: valueError }
  })

  const headersValid = headers.every((h) => !h.key && !h.value)

  const headerConfig = Object.fromEntries(
    input.form.headers.flatMap((header) => {
      const key = header.key.trim()
      const value = header.value.trim()

      return key && value ? [[key, value]] : []
    }),
  )

  const unset: NonNullable<ProviderDefinitionSaveInput["patch"]["unset"]> = [
    ...(input.definition?.env?.length && input.form.envNames !== undefined && !envNames?.length && !env
      ? [["env"] as const]
      : []),
    ...(input.intent === "preview" ? [] : Object.keys(input.definition?.models ?? {})).flatMap((id) =>
      id in modelConfig ? [] : [["models", id] as const],
    ),
    ...parsedModels.flatMap((model) => model.unset),
    ...(input.form.discovery && !listURL && input.definition?.discovery?.list?.url !== undefined
      ? [["discovery", "list", "url"] as const]
      : []),
    ...(input.form.discovery?.listProtocol === "auto" && input.definition?.discovery?.list?.protocol !== undefined
      ? [["discovery", "list", "protocol"] as const]
      : []),
    ...Array.from(
      new Set([
        ...Object.keys(input.definition?.headers ?? {}),
        ...(input.redactedPaths ?? []).flatMap((path) => {
          const name = path[1]

          return path.length === 2 && path[0] === "headers" && name !== undefined ? [name] : []
        }),
      ]),
    ).flatMap((name) =>
      input.form.headers.some((row) => row.key.trim() === name) ? [] : [["headers", name] as const],
    ),
  ]

  const err = {
    providerID: idError ?? existsError,
    name: nameError,
    baseURL: urlError,
    credentialID: credentialError,
    apiKey: requiredKey,
    discoveryURL,
  }

  const ok =
    !idError &&
    !existsError &&
    !nameError &&
    !urlError &&
    !credentialError &&
    !requiredKey &&
    !discoveryURL &&
    modelsValid &&
    headersValid

  if (!ok) return { err, models, headers }

  const definition: FormDefinition = { name }

  if (input.intent !== "preview") definition.models = modelConfig

  if (input.form.protocol) {
    const protocolPackage = providerPackages[input.form.protocol]
    const originalPackage = input.definition?.package
    const keepOriginal = originalPackage !== undefined && protocolFromPackage(originalPackage) === input.form.protocol
    definition.package = keepOriginal ? originalPackage : protocolPackage
  }

  if (env) definition.env = [env]

  if (!env && envNames?.length) definition.env = envNames

  if (baseURL) definition.settings = { baseURL }

  if (Object.keys(headerConfig).length) definition.headers = headerConfig

  if (input.form.discovery) {
    definition.discovery = {
      enabled: input.form.discovery.enabled,
      autoSync: input.form.discovery.autoSync,
    }

    if (listURL) definition.discovery = { ...definition.discovery, list: { url: listURL } }

    if (input.form.discovery.listProtocol !== "auto")
      definition.discovery = {
        ...definition.discovery,
        list: { ...definition.discovery.list, protocol: input.form.discovery.listProtocol },
      }
  }

  const credentialAction: FormState["credentialAction"] = env
    ? "keep"
    : key
      ? "create"
      : input.form.credentialAction === "use"
        ? "use"
        : "keep"

  return {
    err,
    models,
    headers,
    result: {
      providerID,
      name,
      key,
      credentialAction,
      credentialID: input.form.credentialID,
      definition,
      unset,
    },
  }
}

let row = 0

const nextRow = () => `row-${row++}`

export const modelRow = (): ModelRow => ({ row: nextRow(), id: "", name: "", err: {} })

export const headerRow = (): HeaderRow => ({ row: nextRow(), key: "", value: "", err: {} })
