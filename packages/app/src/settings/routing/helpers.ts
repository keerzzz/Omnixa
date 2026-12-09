import type {
  IntegrationInfo,
  ModelGroupAuthored,
  ModelGroupCurrent,
  ModelGroupDefinition,
  ModelGroupRead,
  ModelSourceConnectionRef,
} from "@omnixa/client/promise"
import { activeProviderAccount } from "@/settings/providers/accounts"

export type QuotaObservation = {
  readonly status: string
  readonly observedAt?: number
  readonly freshUntil?: number
  readonly connection?: ModelSourceConnectionRef
}

export type QuoteObservation = {
  readonly status: string
  readonly validFrom?: number
  readonly validUntil?: number
}

export const WEIGHT_SLIDER_MIN = 0.25
export const WEIGHT_SLIDER_MAX = 10
export const WEIGHT_SLIDER_STEP = 0.25

const QUOTA_STRATEGIES = new Set<ModelGroupDefinition["strategy"]>([
  "smart",
  "usage",
  "pace",
  "free",
  "expiring",
  "drain",
])

export function isQuotaStrategy(strategy: ModelGroupDefinition["strategy"]) {
  return QUOTA_STRATEGIES.has(strategy)
}

export function clampWeightSlider(weight: number | undefined) {
  if (weight === undefined || !Number.isFinite(weight) || weight <= 0) return 1
  return Math.min(WEIGHT_SLIDER_MAX, Math.max(WEIGHT_SLIDER_MIN, weight))
}

export function computeWeightShares(weights: readonly (number | undefined)[]): readonly (number | undefined)[] {
  if (weights.length === 0) return []
  const resolved = weights.map((weight) => (weight === undefined ? 1 : weight))
  if (resolved.some((weight) => !Number.isFinite(weight) || weight <= 0)) return weights.map(() => undefined)
  const total = resolved.reduce((sum, weight) => sum + weight, 0)
  return resolved.map((weight) => Math.round((weight / total) * 100))
}

export function connectionRefKey(connection: ModelSourceConnectionRef) {
  return connection.type === "credential" ? `credential:${connection.id}` : `env:${connection.name}`
}

export function activeConnectionRef(integration: IntegrationInfo | undefined): ModelSourceConnectionRef | undefined {
  const account = activeProviderAccount(integration)
  if (account) return { type: "credential", id: account.id }
  const env = integration?.connections.find((connection) => connection.type === "env")
  if (env) return { type: "env", name: env.name }
  return undefined
}

export function resolveQuotaObservation<T extends QuotaObservation>(input: {
  observation: T | undefined
  targetConnection: ModelSourceConnectionRef | undefined
  targetResolved: boolean
}): T | undefined {
  const observation = input.observation
  if (!observation || !input.targetResolved) return undefined
  if (!input.targetConnection) return observation.connection ? undefined : observation
  if (!observation.connection) return undefined
  if (connectionRefKey(observation.connection) !== connectionRefKey(input.targetConnection)) return undefined
  return observation
}

export function quotaObservationStatus(observation: QuotaObservation | undefined, now: number) {
  if (!observation) return "unknown"
  if (observation.status !== "known") return observation.status
  if (observation.observedAt !== undefined && observation.observedAt > now) return "unknown"
  if (observation.freshUntil !== undefined && observation.freshUntil <= now) return "stale"
  return "known"
}

export function hasMissingQuotaObservations(input: {
  strategy: ModelGroupDefinition["strategy"]
  members: ModelGroupDefinition["members"]
  quotaFor: (member: ModelGroupDefinition["members"][number]) => QuotaObservation | undefined
  activeConnectionFor: (member: ModelGroupDefinition["members"][number]) => {
    readonly resolved: boolean
    readonly connection: ModelSourceConnectionRef | undefined
  }
  now?: number
}) {
  if (!isQuotaStrategy(input.strategy)) return false
  const now = input.now ?? Date.now()

  return input.members.some((member) => {
    const observation = input.quotaFor(member)

    if (member.connections === undefined) {
      const target = input.activeConnectionFor(member)
      const matched = resolveQuotaObservation({
        observation,
        targetConnection: target.connection,
        targetResolved: target.resolved,
      })
      return quotaObservationStatus(matched, now) !== "known"
    }

    if (member.connections.length === 0) return false

    return member.connections.some((connection) => {
      const matched = resolveQuotaObservation({
        observation,
        targetConnection: connection.ref,
        targetResolved: true,
      })
      return quotaObservationStatus(matched, now) !== "known"
    })
  })
}

export function nextObservationBoundary(input: {
  members: ModelGroupDefinition["members"]
  quotaFor: (member: ModelGroupDefinition["members"][number]) => QuotaObservation | undefined
  quoteFor?: (member: ModelGroupDefinition["members"][number]) => QuoteObservation | undefined
  now: number
}): number | undefined {
  const candidates = input.members.flatMap((member) => {
    const quota = input.quotaFor(member)
    const quote = input.quoteFor?.(member)
    return [quota?.observedAt, quota?.freshUntil, quote?.validFrom, quote?.validUntil].filter(
      (timestamp): timestamp is number =>
        timestamp !== undefined && Number.isFinite(timestamp) && timestamp > input.now,
    )
  })

  if (candidates.length === 0) return undefined
  return Math.min(...candidates)
}

export function effectiveDefaultGroup(read: ModelGroupRead | undefined): ModelGroupAuthored | undefined {
  const selection = read?.defaultSelection
  if (!selection || !("groupID" in selection)) return undefined
  const active = read?.effective.find((item) => item.groupID === selection.groupID)
  if (!active?.source) return undefined
  return read?.definitions.findLast(
    (item) =>
      item.groupID === selection.groupID &&
      item.source.scope === active.source?.scope &&
      item.source.path === active.source?.path,
  )
}

export type DefaultSelectionSummary =
  | { kind: "group"; groupID: string; name: string }
  | { kind: "model"; providerID: string; modelID: string; name: string; variant?: string }

export function describeDefaultSelection(input: {
  selection: ModelGroupRead["defaultSelection"]
  effective: readonly ModelGroupCurrent[]
  definitions: readonly ModelGroupAuthored[]
  findModel: (ref: { providerID: string; modelID: string }) => { name: string } | undefined
}): DefaultSelectionSummary | undefined {
  const selection = input.selection
  if (!selection) return undefined

  if ("groupID" in selection) {
    const active = input.effective.find((item) => item.groupID === selection.groupID)
    if (active?.definition) {
      return { kind: "group", groupID: selection.groupID, name: active.definition.name || selection.groupID }
    }
    const authored = input.definitions.findLast((item) => item.groupID === selection.groupID)
    return { kind: "group", groupID: selection.groupID, name: authored?.definition.name || selection.groupID }
  }

  const found = input.findModel({ providerID: selection.providerID, modelID: selection.id })
  return {
    kind: "model",
    providerID: selection.providerID,
    modelID: selection.id,
    name: found?.name ?? selection.id,
    variant: selection.variant,
  }
}
