export * as ProviderProbe from "./probe.js"

import { Clock, Duration, Effect, Option, Schema } from "effect"
import type { HttpClientRequest } from "effect/http"
import { LLM, LLMClient, LanguageModel, type AIError, type AIErrorReason } from "@omnixa/ai"
import { Auth, type HttpHandler } from "@omnixa/ai/route"
import { ConfigProvider } from "@omnixa/schema/config/provider"
import { ProviderDiscovery } from "@omnixa/schema/provider-discovery"
import { Provider } from "../provider.js"
import { Config } from "../config.js"
import { ConfigProviderFile } from "../config/provider-file.js"
import { Credential } from "../credential.js"
import { Integration } from "../integration.js"
import { IntegrationConnection } from "../integration/connection.js"
import { ManagedPolicy } from "../managed-policy.js"
import { Model } from "../model.js"
import { ModelResolver } from "../model-resolver.js"
import { effectiveDefinition } from "./discovery.js"

export class InvalidError extends Schema.TaggedError<InvalidError>()("ProviderProbe.Invalid", {
  message: Schema.String,
}) {}
export class PolicyDeniedError extends Schema.TaggedError<PolicyDeniedError>()("ProviderProbe.PolicyDenied", {
  message: Schema.String,
}) {}
export class ConflictError extends Schema.TaggedError<ConflictError>()("ProviderProbe.Conflict", {
  message: Schema.String,
}) {}
export class UnavailableError extends Schema.TaggedError<UnavailableError>()("ProviderProbe.Unavailable", {
  message: Schema.String,
}) {}

export type Error = InvalidError | PolicyDeniedError | ConflictError | UnavailableError

const PROBE_ALLOWED_PACKAGES: ReadonlySet<string> = new Set([
  "@omnixa/ai/providers/openai-compatible",
  "@omnixa/ai/providers/openai-compatible/responses",
  "@omnixa/ai/providers/openai-compatible-responses",
  "@omnixa/ai/providers/anthropic-compatible",
  "@omnixa/ai/providers/google",
])

const PROBE_TIMEOUT_MS = 15_000
const SENSITIVE_HEADER =
  /(?:authorization|api[-_]?key|auth[-_]?token|access[-_]?token|refresh[-_]?token|secret|password|cookie|goog)/i
const STANDARD_PATH_SEGMENTS = new Set(["v1", "v1beta", "chat", "completions", "responses", "messages", "models"])
const SHORT_SECRET_LENGTH = 4
const MAX_MESSAGE_LENGTH = 240

export const probe = Effect.fn("ProviderProbe.probe")(function* (input: ProviderDiscovery.ProbeInput) {
  if (input.credential.type === "key" && !input.credential.key.trim())
    return yield* new InvalidError({ message: "Enter an API key before testing the model" })

  const config = yield* Config.Service
  const providers = yield* Provider.Service
  const integrations = yield* Integration.Service
  const credentials = yield* Credential.Service

  const base = yield* providers.get(input.providerID)
  const definition = yield* resolveDefinition(config, input)
  const modelConfig = definition.models?.[input.modelID]
  const wireModelID = modelConfig?.modelID ?? input.modelID

  const secrets = new Set<string>()
  const pathSecrets = new Set<string>()
  const addSecret = (value: string | undefined) => {
    const trimmed = value?.trim()
    if (trimmed) secrets.add(trimmed)
  }

  // Gate 1: reject environment interpolation in draft base URLs and validate the effective endpoint.
  const draftBaseURLs = draftBaseURLStrings(input)
  for (const url of draftBaseURLs) {
    if (url.includes("${"))
      return yield* new InvalidError({ message: "Draft base URLs cannot contain environment variable interpolation" })
  }
  if (input.credential.type === "key") addSecret(input.credential.key)

  const providerBaseURL =
    typeof definition.settings?.baseURL === "string" ? definition.settings.baseURL : base?.settings?.baseURL
  const modelBaseURL = typeof modelConfig?.settings?.baseURL === "string" ? modelConfig.settings.baseURL : undefined
  for (const candidate of [providerBaseURL, modelBaseURL]) {
    if (typeof candidate !== "string") continue
    const expanded = expandEnvironment(candidate, addSecret)
    const parsed = parseHttpURL(expanded)
    if (!parsed) return yield* new InvalidError({ message: "The base URL must use HTTP or HTTPS" })
  }
  const rawPackage = modelConfig?.package ?? definition.package ?? base?.package
  if (providerBaseURL === undefined && modelBaseURL === undefined && rawPackage !== "@omnixa/ai/providers/google")
    return yield* new InvalidError({ message: "Enter a base URL before testing the model" })

  // Gate 2: policy, adoption, and disabled state admission.
  const entries = yield* config.entries()
  const managed = Option.getOrUndefined(yield* Effect.serviceOption(ManagedPolicy.Service))
  const policies = ManagedPolicy.statements(entries, managed?.current() ?? { statements: [] })
  if (ManagedPolicy.decision(policies, "provider.use", input.providerID) === "deny")
    return yield* new PolicyDeniedError({ message: "Provider use is denied by policy" })
  const pendingAdoption = entries.some((entry) => {
    if (entry.type !== "document") return false
    const adoption = entry.info.providers?.[input.providerID]?.adoption
    return adoption !== undefined && adoption.phase !== "ready"
  })
  if (pendingAdoption || (definition.adoption && definition.adoption.phase !== "ready"))
    return yield* new ConflictError({ message: "This provider adoption has not finished" })
  if (definition.disabled === true || modelConfig?.disabled === true)
    return yield* new ConflictError({ message: "This provider or model is disabled" })

  // Gate 3: connection ownership and read-only credential lookup (never refresh or write back OAuth).
  // Ownership is checked against the provider's own integration, not the selected connection's credential store.
  const integrationID = base?.integrationID ?? Integration.ID.make(input.providerID)
  const available = (yield* integrations.get(integrationID))?.connections ?? []
  const connectionCredential = input.credential.type === "connection" ? input.credential.connection : undefined
  if (
    connectionCredential !== undefined &&
    !available.some((item) => IntegrationConnection.key(item) === IntegrationConnection.key(connectionCredential))
  )
    return yield* new InvalidError({ message: "The selected connection does not belong to this provider" })
  const selected =
    connectionCredential !== undefined
      ? available.find((item) => IntegrationConnection.key(item) === IntegrationConnection.key(connectionCredential))
      : input.credential.type === "active"
        ? available[0]
        : undefined

  let credential: Credential.Value | undefined
  if (input.credential.type === "key") {
    credential = Credential.Key.make({ type: "key", key: input.credential.key })
  } else if (input.credential.type !== "none" && selected) {
    if (selected.type === "credential") {
      const stored = yield* credentials.get(selected.id)
      if (!stored) return yield* new UnavailableError({ message: "The selected connection no longer has a credential" })
      if (stored.value.type === "external")
        return yield* new InvalidError({ message: "External credentials cannot be probed" })
      credential = stored.value
    } else {
      const key = process.env[selected.name]
      if (!key) return yield* new UnavailableError({ message: "The selected environment credential is not set" })
      credential = Credential.Key.make({ type: "key", key })
    }
  }
  if (credential?.type === "key") addSecret(credential.key)
  if (credential?.type === "oauth") addSecret(credential.access)
  if (credential?.type === "external")
    return yield* new InvalidError({ message: "External credentials cannot be probed" })

  // Gate 4: final effective package (including modelConfig.package) must pass the exact whitelist.
  if (rawPackage === undefined || Provider.isAISDK(rawPackage) || !PROBE_ALLOWED_PACKAGES.has(rawPackage))
    return yield* new InvalidError({ message: "This provider package is not allowed for connectivity testing" })

  const none = input.credential.type === "none"
  const providerSettings = Provider.mergeOverlay(base?.settings, definition.settings)
  const providerHeaders = Provider.mergeHeaders(base?.headers, definition.headers)
  const providerBody = Provider.mergeOverlay(base?.body, definition.body)
  const settings = Provider.mergeOverlay(providerSettings, modelConfig?.settings) ?? {}
  const headers = Provider.mergeHeaders(providerHeaders, modelConfig?.headers) ?? {}
  const body = Provider.mergeOverlay(providerBody, modelConfig?.body)

  const runtimeInfo: Model.RuntimeInfo = {
    id: input.modelID,
    modelID: wireModelID,
    providerID: input.providerID,
    canonical: definition.canonical ?? base?.canonical,
    name: modelConfig?.name ?? wireModelID,
    package: rawPackage,
    settings: settings as Provider.Settings,
    headers,
    body,
    capabilities: Model.Capabilities.default(),
    variants: (modelConfig?.variants ?? []).map((variant) => ({
      id: variant.id,
      ...(variant.settings === undefined ? {} : { settings: variant.settings }),
      ...(variant.headers === undefined ? {} : { headers: variant.headers }),
      ...(variant.body === undefined ? {} : { body: variant.body }),
    })),
    time: { released: 0 },
    cost: [],
    status: "active" as const,
    enabled: true,
    limit: { context: 200_000, output: 32_000 },
  }
  collectSecrets({
    secrets,
    pathSecrets,
    addSecret,
    settings,
    headers,
    baseURLs: [providerBaseURL, modelBaseURL],
  })
  const withVariantModel = yield* ModelResolver.withVariant(runtimeInfo, input.variant).pipe(
    Effect.catchTag("SessionRunnerModel.VariantUnavailableError", (error) =>
      Effect.fail(
        new InvalidError({
          message: sanitizeProbeMessage(error.message, secrets, { errorKind: "configuration" }, pathSecrets),
        }),
      ),
    ),
  )
  const variantSettings = (withVariantModel.settings ?? {}) as Provider.Settings
  const variantHeaders = withVariantModel.headers ?? {}
  const variantBaseURL = typeof variantSettings.baseURL === "string" ? variantSettings.baseURL : undefined
  if (variantBaseURL !== undefined) {
    const expanded = expandEnvironment(variantBaseURL, addSecret)
    if (!parseHttpURL(expanded)) return yield* new InvalidError({ message: "The base URL must use HTTP or HTTPS" })
  }
  collectSecrets({
    secrets,
    pathSecrets,
    addSecret,
    settings: variantSettings,
    headers: variantHeaders,
    baseURLs: [variantBaseURL],
  })
  const effectiveBaseURL = variantBaseURL ?? modelBaseURL ?? providerBaseURL
  // Gate 5: credential: none strips authored auth settings and headers; credential: none, or active with no bound
  // credential and no explicit auth settings, must never fall back to ambient environment credentials. Apply after
  // variant overlays so a variant cannot reintroduce auth.
  const suppressAmbient = none || (credential === undefined && !hasExplicitAuthSettings(variantSettings))
  const finalSettings = none ? stripAuthSettings(variantSettings) : variantSettings
  const finalHeaders = none ? stripAuthHeaders(variantHeaders) : variantHeaders
  const resolvedModel: Model.RuntimeInfo = {
    ...withVariantModel,
    settings: finalSettings,
    headers: finalHeaders,
  }
  const llm = Option.getOrUndefined(yield* Effect.serviceOption(LLMClient.Service))
  if (!llm) return yield* new UnavailableError({ message: "The model client is unavailable" })

  const loaded = yield* ModelResolver.fromCatalogModel(resolvedModel, credential, {
    loadPackage: (specifier) =>
      Provider.isAISDK(specifier) || !PROBE_ALLOWED_PACKAGES.has(specifier)
        ? Effect.fail(
            new Provider.LoadError({
              package: specifier,
              cause: new Error("This provider package is not allowed for connectivity testing"),
            }),
          )
        : Provider.loadPackage(specifier),
  }).pipe(
    Effect.catchTag(
      [
        "SessionRunnerModel.UnsupportedPackageError",
        "SessionRunnerModel.ModelConfigurationError",
        "SessionRunnerModel.ModelInitializationError",
        "SessionRunnerModel.UnresolvedProviderVariablesError",
        "SessionRunnerModel.UnsupportedCompactionError",
      ],
      (error) =>
        Effect.fail(
          new InvalidError({
            message: sanitizeProbeMessage(error.message, secrets, { errorKind: "configuration" }, pathSecrets),
          }),
        ),
    ),
  )

  const model = suppressAmbient
    ? LanguageModel.update(loaded, { route: loaded.route.with({ auth: Auth.none }) })
    : loaded

  let observedUrl: string | undefined
  let observedStatus: number | undefined
  const middleware = (request: HttpClientRequest.HttpClientRequest, handler: HttpHandler) => {
    observedUrl = request.url
    return handler(request).pipe(
      Effect.tap((response) =>
        Effect.sync(() => {
          observedStatus = response.status
        }),
      ),
    )
  }

  const started = yield* Clock.monotonicTimeNanos
  const request = LLM.request({ model, prompt: "Hello", generation: { maxTokens: 1 } })
  const outcome = yield* llm.generate(request, { http: middleware }).pipe(
    Effect.map(() => ({ _tag: "ok" as const, status: observedStatus })),
    Effect.catch((error: AIError) => Effect.succeed({ _tag: "error" as const, error })),
    Effect.timeoutOrElse({
      duration: Duration.millis(PROBE_TIMEOUT_MS),
      orElse: () => Effect.succeed({ _tag: "timeout" as const }),
    }),
  )
  const elapsed = (yield* Clock.monotonicTimeNanos) - started
  const latencyMs = elapsed <= 0n ? 0 : Number((elapsed + 500_000n) / 1_000_000n)
  const endpoint = sanitizeProbeEndpoint(observedUrl ?? effectiveBaseURL, wireModelID, secrets)
  if (outcome._tag === "ok") {
    return {
      ok: true,
      latencyMs,
      ...(outcome.status === undefined ? {} : { httpStatus: outcome.status }),
      ...(endpoint === undefined ? {} : { endpoint }),
    } satisfies ProviderDiscovery.ProbeResult
  }
  if (outcome._tag === "timeout") {
    return {
      ok: false,
      latencyMs,
      ...(observedStatus === undefined ? {} : { httpStatus: observedStatus }),
      ...(endpoint === undefined ? {} : { endpoint }),
      errorKind: "timeout" as const,
      message: "Upstream request timed out",
    } satisfies ProviderDiscovery.ProbeResult
  }
  const httpStatus = outcome.error.reason.http?.status ?? observedStatus
  const errorKind = classifyError(outcome.error.reason, httpStatus)
  return {
    ok: false,
    latencyMs,
    ...(httpStatus === undefined ? {} : { httpStatus }),
    ...(endpoint === undefined ? {} : { endpoint }),
    errorKind,
    message: sanitizeProbeMessage(outcome.error.reason.message, secrets, { errorKind, httpStatus }, pathSecrets),
  } satisfies ProviderDiscovery.ProbeResult
})

function resolveDefinition(config: Config.Interface, input: ProviderDiscovery.ProbeInput) {
  if (input.definition.type === "new") return Effect.succeed(new ConfigProvider.Info(input.definition.definition))
  if (!config.provider)
    return Effect.fail(new UnavailableError({ message: "Authored provider definitions are unavailable" }))
  const draft = input.definition
  return config.provider.transaction(draft.target, (file) =>
    Effect.gen(function* () {
      if (file.target.digest !== draft.expectedDigest)
        return yield* new ConfigProviderFile.ConflictError({
          target: file.target,
          message: "The configuration changed since it was read",
        })
      const candidate = yield* ConfigProviderFile.preview(file, input.providerID, draft.patch)
      return yield* effectiveDefinition(config, input.providerID, draft.target, candidate)
    }),
  )
}

function draftBaseURLStrings(input: ProviderDiscovery.ProbeInput) {
  if (input.definition.type === "new") {
    const definition = input.definition.definition
    return [
      definition.settings?.baseURL,
      ...Object.values(definition.models ?? {}).flatMap((model) => [
        model.settings?.baseURL,
        ...(model.variants ?? []).map((variant) => variant.settings?.baseURL),
      ]),
    ].filter((value): value is string => typeof value === "string")
  }
  const set = input.definition.patch.set
  return [
    set?.settings?.baseURL,
    ...Object.values(set?.models ?? {}).flatMap((model) => [
      model?.settings?.baseURL,
      ...(model?.variants ?? []).map((variant) => variant.settings?.baseURL),
    ]),
  ].filter((value): value is string => typeof value === "string")
}

function expandEnvironment(value: string, addSecret: (value: string | undefined) => void) {
  if (!value.includes("${")) return value
  return value.replace(/\$\{([^}]+)\}/g, (placeholder, name: string) => {
    const resolved = process.env[name]
    if (resolved === undefined) return placeholder
    addSecret(resolved)
    return resolved
  })
}

function parseHttpURL(value: string) {
  if (!URL.canParse(value)) return undefined
  const url = new URL(value)
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
  return url
}

function hasExplicitAuthSettings(settings: Readonly<Record<string, unknown>>) {
  return ["apiKey", "authToken", "accessToken"].some((key) => {
    const value = settings[key]
    return typeof value === "string" && value.trim() !== ""
  })
}

function stripAuthSettings(settings: Provider.Settings): Provider.Settings {
  return Object.fromEntries(
    Object.entries(settings).filter(([key]) => key !== "apiKey" && key !== "authToken" && key !== "accessToken"),
  )
}

function stripAuthHeaders(headers: Readonly<Record<string, string>>) {
  return Object.fromEntries(
    Object.entries(headers).filter(([key]) => {
      const lower = key.toLowerCase()
      return lower !== "authorization" && lower !== "x-api-key" && lower !== "x-goog-api-key"
    }),
  )
}

function collectSecrets(input: {
  secrets: Set<string>
  pathSecrets: Set<string>
  addSecret: (value: string | undefined) => void
  settings: Readonly<Record<string, unknown>>
  headers: Readonly<Record<string, string>>
  baseURLs: ReadonlyArray<string | undefined>
}) {
  for (const key of ["apiKey", "authToken", "accessToken"]) {
    const value = input.settings[key]
    if (typeof value === "string") input.addSecret(value)
  }
  for (const [key, value] of Object.entries(input.headers)) {
    if (SENSITIVE_HEADER.test(key)) input.addSecret(value)
  }
  for (const baseURL of input.baseURLs) {
    if (typeof baseURL !== "string") continue
    const parsed = parseHttpURL(expandEnvironment(baseURL, input.addSecret))
    if (!parsed) continue
    input.addSecret(parsed.username)
    input.addSecret(parsed.password)
    for (const value of parsed.searchParams.values()) input.addSecret(value)
    for (const segment of parsed.pathname.split("/")) {
      if (!segment) continue
      const decoded = decodeSegment(segment)
      if (!isStandardPathSegment(decoded, undefined) && decoded.length >= SHORT_SECRET_LENGTH)
        input.pathSecrets.add(decoded)
    }
  }
}

function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function isStandardPathSegment(segment: string, modelID: string | undefined) {
  if (STANDARD_PATH_SEGMENTS.has(segment)) return true
  if (modelID === undefined) return false
  return segment === `${modelID}:generateContent` || segment === `${modelID}:streamGenerateContent`
}

export function sanitizeProbeEndpoint(
  rawUrl: string | undefined,
  modelID: string | undefined,
  secrets: ReadonlySet<string>,
): string | undefined {
  if (rawUrl === undefined) return undefined
  const parsed = parseHttpURL(rawUrl)
  if (!parsed) return undefined
  const sanitizedSegments = parsed.pathname.split("/").map((segment) => {
    if (!segment) return segment
    const decoded = decodeSegment(segment)
    if (!isStandardPathSegment(decoded, modelID)) return "[REDACTED]"
    if (hitsSecret(decoded, secrets) || hitsSecret(segment, secrets)) return "[REDACTED]"
    return segment
  })
  const pathname = sanitizedSegments.join("/") || "/"
  const host = hitsSecret(parsed.host, secrets) ? "[REDACTED]" : parsed.host
  return `${parsed.protocol}//${host}${pathname.startsWith("/") ? pathname : `/${pathname}`}`
}

function hitsSecret(value: string, secrets: ReadonlySet<string>) {
  const lower = value.toLowerCase()
  for (const secret of secrets) {
    if (secret && lower.includes(secret.toLowerCase())) return true
  }
  return false
}

export function sanitizeProbeMessage(
  rawMessage: string,
  secrets: ReadonlySet<string>,
  context: {
    readonly errorKind: NonNullable<ProviderDiscovery.ProbeResult["errorKind"]>
    readonly httpStatus?: number
  },
  pathSecrets: ReadonlySet<string> = new Set(),
): string {
  const hasShortSecret = Array.from(secrets).some((secret) => secret.length < SHORT_SECRET_LENGTH)
  if (hasShortSecret && (hitsSecret(rawMessage, secrets) || /https?:\/\//i.test(rawMessage)))
    return fallbackDiagnostic(context.errorKind, context.httpStatus)
  const replacedUrls = rawMessage.replace(/https?:\/\/[^\s"'<>]+/gi, (match) => {
    return sanitizeProbeEndpoint(match, undefined, secrets) ?? "[REDACTED]"
  })
  const ordered = Array.from(new Set([...secrets, ...pathSecrets]))
    .filter((secret) => secret.length > 0)
    .toSorted((left, right) => right.length - left.length)
  const redacted =
    ordered.length === 0
      ? replacedUrls
      : replacedUrls.replace(new RegExp(ordered.map(escapeRegExp).join("|"), "gi"), "[REDACTED]")
  const sanitized = redacted
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]+/g, "[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]+/g, "[REDACTED]")
    .replace(/\b(authorization|api[-_]?key|x-api-key|x-goog-api-key|cookie)\b\s*[:=]\s*[^\s,;]+/gi, "$1: [REDACTED]")
    .replace(/\s+/g, " ")
    .trim()
  if (!sanitized) return fallbackDiagnostic(context.errorKind, context.httpStatus)
  return sanitized.length > MAX_MESSAGE_LENGTH ? sanitized.slice(0, MAX_MESSAGE_LENGTH) : sanitized
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function fallbackDiagnostic(errorKind: string, httpStatus: number | undefined) {
  if (httpStatus === 401) return "Authentication failed (HTTP 401)"
  if (httpStatus === 403) return "Access forbidden (HTTP 403)"
  if (httpStatus !== undefined) return `Upstream request failed (HTTP ${httpStatus})`
  if (errorKind === "timeout") return "Upstream request timed out"
  if (errorKind === "auth") return "Authentication failed"
  if (errorKind === "forbidden") return "Access forbidden"
  if (errorKind === "configuration") return "Invalid provider configuration"
  return "Upstream request failed"
}

function classifyError(
  reason: AIErrorReason,
  httpStatus: number | undefined,
): NonNullable<ProviderDiscovery.ProbeResult["errorKind"]> {
  if (httpStatus === 401) return "auth"
  if (httpStatus === 403) return "forbidden"
  if (httpStatus === 404) return "not-found"
  if (httpStatus === 429) return "rate-limit"
  switch (reason._tag) {
    case "Authentication":
      return "auth"
    case "RateLimit":
    case "QuotaExceeded":
      return "rate-limit"
    case "InvalidRequest":
    case "ContentPolicy":
      return "invalid"
    case "Transport":
      return reason.code === "Timeout" ? "timeout" : "transport"
    case "Timeout":
      return "timeout"
    case "ProviderInternal":
    case "InvalidProviderOutput":
      return "provider"
    default:
      return "unknown"
  }
}
