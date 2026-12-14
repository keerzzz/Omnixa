import type {
  ExecutionSourceCatalogEntry,
  ExecutionSourceConnection,
  ExecutionSourceModelDescriptor,
  ExecutionSourceOptionValue,
  ExecutionSourcePreferences,
  ExecutionSourceSelection,
} from "@omnixa/client/promise"

const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/

const CUSTOM_MODEL_ENABLED_SOURCES = new Set(["claude-code", "codex"])

export function normalizeExecutionSourceOptions(
  options: Record<string, ExecutionSourceOptionValue> | undefined,
): Record<string, ExecutionSourceOptionValue> | undefined {
  if (!options) return undefined
  const entries = Object.entries(options)
    .filter((entry): entry is [string, ExecutionSourceOptionValue] => entry[1] !== undefined)
    .toSorted(([left], [right]) => left.localeCompare(right))
  if (entries.length === 0) return undefined
  return Object.fromEntries(entries)
}

export function sameExecutionSourceConnection(
  left: ExecutionSourceConnection | undefined,
  right: ExecutionSourceConnection | undefined,
) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null)
}

export function sameExecutionSource(
  left: ExecutionSourceSelection | undefined,
  right: ExecutionSourceSelection | undefined,
) {
  if (!left && !right) return true
  if (!left || !right) return false
  return (
    left.source === right.source &&
    left.contributionID === right.contributionID &&
    left.model === right.model &&
    left.modelProvider === right.modelProvider &&
    sameExecutionSourceConnection(left.connection, right.connection) &&
    JSON.stringify(normalizeExecutionSourceOptions(left.options) ?? null) ===
      JSON.stringify(normalizeExecutionSourceOptions(right.options) ?? null)
  )
}

export function findCatalogEntryForSelection(
  catalog: readonly ExecutionSourceCatalogEntry[],
  selection: ExecutionSourceSelection | undefined,
): ExecutionSourceCatalogEntry | undefined {
  const sourceID = selection?.source ?? "builtin"
  if (selection?.contributionID) {
    return catalog.find((item) => item.contributionID === selection.contributionID && item.id === sourceID)
  }
  return catalog.find((item) => item.id === sourceID)
}

export function executionSourceSnapshot(
  entry: ExecutionSourceCatalogEntry | undefined,
  connection?: ExecutionSourceConnection,
) {
  if (!entry?.snapshots) return undefined
  const instance = connection
    ? entry.instances.find((item) => sameExecutionSourceConnection(item.connection, connection))
    : (entry.instances.find((item) => item.id === "native-default") ?? entry.instances[0])
  return entry.snapshots.find((snapshot) => snapshot.instanceID === instance?.id)
}

export function executionSourceModels(
  entry: ExecutionSourceCatalogEntry | undefined,
  connection?: ExecutionSourceConnection,
): readonly ExecutionSourceModelDescriptor[] {
  if (!entry?.snapshots) return entry?.models ?? []
  const snapshot = executionSourceSnapshot(entry, connection)
  if (!snapshot || (snapshot.status !== "ready" && (snapshot.status !== "stale" || snapshot.succeededAt === undefined)))
    return []
  // Following the CLI default must not pin today's default model or its provider.
  return [{ id: "default", name: "default" }, ...snapshot.models.filter((model) => model.id !== "default")]
}

export function findSelectedModelDescriptor(
  selection: ExecutionSourceSelection | undefined,
  entry: ExecutionSourceCatalogEntry | undefined,
): ExecutionSourceModelDescriptor | undefined {
  if (!selection || selection.source === "builtin" || !entry) return undefined
  const models = entry.snapshots ? (executionSourceSnapshot(entry, selection.connection)?.models ?? []) : entry.models
  if (!selection.model || selection.model === "default") {
    return models.find((item) => item.isDefault) ?? (entry.snapshots ? undefined : models[0])
  }
  return models.find(
    (item) =>
      item.id === selection.model && (!selection.modelProvider || item.modelProvider === selection.modelProvider),
  )
}

export function executionSourceEffortOf(selection: ExecutionSourceSelection | undefined): string | undefined {
  const effort = selection?.options?.effort
  return typeof effort === "string" && effort.length > 0 ? effort : undefined
}

export function executionSourceSupportedEfforts(
  selection: ExecutionSourceSelection | undefined,
  entry: ExecutionSourceCatalogEntry | undefined,
): readonly string[] {
  if (!selection || selection.source === "builtin" || !entry) return []
  if (!entry.enabled || entry.availability.status !== "ready" || !entry.verifiedProducer) return []
  const model = findSelectedModelDescriptor(selection, entry)
  if (!model?.supportedEfforts?.length) return []
  return model.supportedEfforts
}

export function executionSourceUnsupportedEffort(
  selection: ExecutionSourceSelection | undefined,
  entry: ExecutionSourceCatalogEntry | undefined,
): string | undefined {
  const saved = executionSourceEffortOf(selection)
  if (!saved || !entry || !entry.enabled || entry.availability.status !== "ready") return undefined
  const supported = executionSourceSupportedEfforts(selection, entry)
  if (supported.includes(saved)) return undefined
  return saved
}

export function isExecutionSourceCandidateReady(entry: ExecutionSourceCatalogEntry): boolean {
  if (entry.kind !== "external") return false
  if (!entry.enabled || !entry.verifiedProducer || entry.availability.status !== "ready") return false
  return entry.instances.some((instance) => instance.available)
}

export function canAcceptCustomExecutionSourceModel(
  entry: ExecutionSourceCatalogEntry | undefined,
  connection: ExecutionSourceConnection | undefined,
): boolean {
  if (!entry || !isExecutionSourceCandidateReady(entry)) return false
  if (!CUSTOM_MODEL_ENABLED_SOURCES.has(entry.id)) return false
  if (!connection) return entry.instances.some((item) => item.available)
  const matched = entry.instances.find((item) => sameExecutionSourceConnection(item.connection, connection))
  return matched ? matched.available : false
}

export function validateCustomExecutionSourceModel(
  raw: string,
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: "empty" | "control_chars" } {
  const value = raw.trim()
  if (!value) return { ok: false, reason: "empty" }
  if (CONTROL_CHAR_PATTERN.test(value)) return { ok: false, reason: "control_chars" }
  return { ok: true, value }
}

export function describeExecutionSourceUnavailable(
  selection: ExecutionSourceSelection | undefined,
  entry: ExecutionSourceCatalogEntry | undefined,
  options?: { readonly catalogLoaded?: boolean; readonly connected?: boolean },
): string | undefined {
  if (!selection || selection.source === "builtin") return undefined
  if (options?.connected === false) return undefined
  if (options?.catalogLoaded === false && !entry) return undefined
  if (!entry) return `Execution source "${selection.source}" is not installed or loaded`
  if (!entry.enabled) return `Execution source "${entry.name}" is disabled`
  if (entry.availability.status === "ready") {
    if (selection.connection) {
      const matched = entry.instances.find((item) =>
        sameExecutionSourceConnection(item.connection, selection.connection),
      )
      if (!matched && entry.snapshots) return "Selected connection instance is no longer available"
      if (matched && !matched.available) {
        return matched.unavailableReason ?? `Connection "${matched.label}" is unavailable`
      }
    }
    return undefined
  }
  return entry.availability.reason
}

export function formatExecutionSourceTriggerLabel(
  selection: ExecutionSourceSelection | undefined,
  entry: ExecutionSourceCatalogEntry | undefined,
): string {
  const shortName =
    entry?.id === "claude-code" || selection?.source === "claude-code"
      ? "Claude"
      : entry?.id === "codex" || selection?.source === "codex"
        ? "Codex"
        : (entry?.name ?? selection?.source ?? "Omnixa")
  if (!selection || selection.source === "builtin") return shortName
  const descriptor = findSelectedModelDescriptor(selection, entry)
  const modelLabel =
    !selection.model || selection.model === "default" ? "default" : (descriptor?.name ?? selection.model)
  return `${shortName} · ${modelLabel}`
}

export type ResolvedExecutionSourceConnection =
  | { readonly ok: true; readonly connection: ExecutionSourceConnection | undefined }
  | { readonly ok: false; readonly reason: string }

/**
 * Resolves the exact connection instance to submit for an external execution source.
 * Never silently falls back to the first available instance when the user's selected
 * or currently bound connection instance is unavailable or missing.
 */
export function resolveActiveExecutionSourceConnection(
  entry: ExecutionSourceCatalogEntry | undefined,
  manualConnection: ExecutionSourceConnection | undefined,
  currentSelection: ExecutionSourceSelection | undefined,
): ResolvedExecutionSourceConnection {
  if (!entry) return { ok: false, reason: "Execution source is unavailable" }
  const target =
    manualConnection ??
    (currentSelection &&
    currentSelection.source === entry.id &&
    (!currentSelection.contributionID || currentSelection.contributionID === entry.contributionID)
      ? currentSelection.connection
      : undefined)

  if (target) {
    const matched = entry.instances.find((item) => sameExecutionSourceConnection(item.connection, target))
    if (matched) {
      if (matched.available) return { ok: true, connection: matched.connection }
      return { ok: false, reason: matched.unavailableReason ?? "Selected connection instance is unavailable" }
    }
    if (entry.instances.length > 0) {
      return { ok: false, reason: "Selected connection instance is no longer available" }
    }
    return { ok: true, connection: target }
  }

  const firstAvailable = entry.instances.find((item) => item.available)
  if (firstAvailable) return { ok: true, connection: firstAvailable.connection }
  if (entry.instances.length === 0) return { ok: true, connection: undefined }
  return { ok: false, reason: entry.instances[0]?.unavailableReason ?? "No available connection instance" }
}

export type ExecutionSourceProtectionStatus = "unprotected" | "protected" | "checking" | "error"

export type ExecutionSourceSendBlockReason = "checking" | "error"

export type ExecutionSourceControl = {
  catalog: () => readonly ExecutionSourceCatalogEntry[]
  preferences?: () => ExecutionSourcePreferences | undefined
  showInComposer?: () => boolean
  canSwitch?: () => boolean
  canReturnToOmnixa?: () => boolean
  protectionStatus?: () => ExecutionSourceProtectionStatus
  sendBlockReason?: () => ExecutionSourceSendBlockReason | undefined
  retryProtectionCheck?: () => Promise<void>
  catalogLoaded?: () => boolean
  connected?: () => boolean
  catalogError?: () => string | undefined
  refresh?: () => Promise<void>
  selection: () => ExecutionSourceSelection | undefined
  entry: () => ExecutionSourceCatalogEntry | undefined
  unavailableReason: () => string | undefined
  supportedEfforts?: () => readonly string[]
  effort?: () => string | undefined
  unsupportedEffort?: () => string | undefined
  ready: () => boolean
  loading: () => boolean
  select: (next: ExecutionSourceSelection | undefined, options?: { readonly inheritEffort?: boolean }) => void
  setModel: (model: string | undefined, modelProvider?: string) => void
  setConnection: (connection: ExecutionSourceConnection | undefined) => void
  setEffort?: (effort: string | undefined) => void
}
