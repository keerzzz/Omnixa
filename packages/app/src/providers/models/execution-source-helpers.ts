import type {
  ExecutionSourceCatalogEntry,
  ExecutionSourceConnection,
  ExecutionSourceSelection,
} from "@omnixa/client/promise"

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
    JSON.stringify(left.connection ?? null) === JSON.stringify(right.connection ?? null)
  )
}

export function describeExecutionSourceUnavailable(
  selection: ExecutionSourceSelection | undefined,
  entry: ExecutionSourceCatalogEntry | undefined,
): string | undefined {
  if (!selection || selection.source === "builtin") return undefined
  if (!entry) return `Execution source "${selection.source}" is not installed or loaded`
  if (!entry.enabled) return `Execution source "${entry.name}" is disabled`
  if (entry.availability.status === "ready") return undefined
  return entry.availability.reason
}

export type ExecutionSourceControl = {
  catalog: () => readonly ExecutionSourceCatalogEntry[]
  selection: () => ExecutionSourceSelection | undefined
  entry: () => ExecutionSourceCatalogEntry | undefined
  unavailableReason: () => string | undefined
  ready: () => boolean
  loading: () => boolean
  select: (next: ExecutionSourceSelection | undefined) => void
  setModel: (model: string | undefined, modelProvider?: string) => void
  setConnection: (connection: ExecutionSourceConnection | undefined) => void
}
