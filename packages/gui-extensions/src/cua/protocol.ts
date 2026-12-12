// Phase 3-Spike CUA protocol types (experimental Linux prototype; cross-platform API not yet frozen).
// Zero Electron imports so Broker state machine and helper channel are directly testable under Bun/Node.

export type InputTier = "tier1_atspi" | "tier2_window" | "tier3_xtest"

export type DispatchStatus = "not_sent" | "sent" | "possibly_sent"

export type CuaErrorCode =
  | "STALE_STATE"
  | "CONCURRENT_ACTION"
  | "CONTROL_STOPPED"
  | "HELPER_UNAVAILABLE"
  | "SUBAGENT_FORBIDDEN"
  | "UNAUTHORIZED_CALLER"
  | "INVALID_ARGUMENT"
  | "ACTION_FAILED"

export type BrokerPhase = "idle" | "ready" | "in_flight" | "unknown_outcome" | "stopped"

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface AccessibleNode {
  readonly nodeID: string
  readonly appName: string
  readonly windowTitle: string
  readonly role: string
  readonly name: string
  readonly actions: readonly string[]
  readonly editable: boolean
  readonly rect: Rect
}

export interface DesktopSnapshot {
  readonly focusWindow: number
  readonly pointer: Point
  readonly nodes: readonly AccessibleNode[]
}

export interface CuaObservation {
  readonly leaseID: string
  readonly leaseGeneration: number
  readonly stateID: string
  readonly frameID: string
  readonly observedAtMs: number
  readonly snapshot: DesktopSnapshot
}

export interface CuaAttribution {
  readonly sessionID: string
  readonly messageID: string
  readonly toolCallID: string
  readonly isSubagent?: boolean
  readonly parentSessionID?: string
}

export type CuaAction =
  | {
      readonly kind: "atspi_click"
      readonly tier: "tier1_atspi"
      readonly appName: string
      readonly role: string
      readonly name: string
    }
  | {
      readonly kind: "atspi_set_text"
      readonly tier: "tier1_atspi"
      readonly appName: string
      readonly role: string
      readonly name: string
      readonly text: string
    }
  | {
      readonly kind: "xtest_click"
      readonly tier: "tier3_xtest"
      readonly x: number
      readonly y: number
      readonly button?: number
    }
  | {
      readonly kind: "xtest_type"
      readonly tier: "tier3_xtest"
      readonly text: string
    }

export interface CuaActionRequest {
  readonly actionID?: string
  readonly connectionID: string
  readonly leaseID: string
  readonly stateID: string
  readonly attribution: CuaAttribution
  readonly action: CuaAction
  readonly timeoutMs?: number
}

export interface TierMeasurement {
  readonly focusBefore: number
  readonly focusAfter: number
  readonly focusChanged: boolean
  readonly pointerBefore: Point
  readonly pointerAfter: Point
  readonly pointerMoved: boolean
}

export interface CuaActionOutcome {
  readonly ok: boolean
  readonly actionID: string
  readonly dispatchStatus: DispatchStatus
  readonly actionSent: boolean
  readonly code?: CuaErrorCode
  readonly message?: string
  readonly tier?: InputTier
  readonly nextStateID?: string
  readonly measurement?: TierMeasurement
}

export interface CuaLease {
  readonly leaseID: string
  readonly leaseGeneration: number
  readonly connectionID: string
  readonly rootSessionID: string
}

export interface CuaHelperDispatchResult {
  readonly ok: boolean
  readonly dispatched: boolean
  readonly code?: CuaErrorCode
  readonly message?: string
  readonly measurement?: TierMeasurement
  readonly snapshot?: DesktopSnapshot
}

export interface CuaHelperTransport {
  readonly observe: (signal?: AbortSignal) => Promise<DesktopSnapshot>
  readonly execute: (
    actionID: string,
    action: CuaAction,
    signal?: AbortSignal,
  ) => Promise<CuaHelperDispatchResult>
  readonly kill: () => Promise<void>
}
