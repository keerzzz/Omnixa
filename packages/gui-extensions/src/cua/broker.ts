// Phase 3-Spike Desktop CUA Broker:
// - Root-session enforcement (rejects child/subagent sessions before touching Helper)
// - Exclusive single lease with monotonic leaseGeneration & connection replacement preemption
// - Atomic stateID consumption (rejects concurrent same-stateID and stale stateID as `not_sent`)
// - Explicit `possibly_sent` (`actionSent: true`) boundary on post-write loss/timeout/cancel (NEVER replays)
// - Esc KillSwitch race handling (immediately kills Helper and invalidates in-flight results)
// Zero Electron imports.

import type {
  BrokerPhase,
  CuaActionOutcome,
  CuaActionRequest,
  CuaAttribution,
  CuaErrorCode,
  CuaHelperTransport,
  CuaLease,
  CuaObservation,
} from "./protocol"

export interface CuaBrokerOptions {
  readonly platform?: NodeJS.Platform
  readonly helper?: CuaHelperTransport
  readonly onKillSwitch?: (reason: string) => void
}

export interface CuaBroker {
  readonly phase: () => BrokerPhase
  readonly activeLease: () => CuaLease | undefined
  readonly leaseGeneration: () => number
  readonly acquireLease: (input: {
    readonly connectionID: string
    readonly attribution: CuaAttribution
  }) =>
    | { readonly ok: true; readonly lease: CuaLease }
    | { readonly ok: false; readonly code: CuaErrorCode; readonly message: string }
  readonly observe: (input: {
    readonly connectionID: string
    readonly leaseID: string
    readonly attribution: CuaAttribution
    readonly signal?: AbortSignal
  }) => Promise<
    | { readonly ok: true; readonly observation: CuaObservation }
    | { readonly ok: false; readonly code: CuaErrorCode; readonly message: string }
  >
  readonly act: (request: CuaActionRequest, signal?: AbortSignal) => Promise<CuaActionOutcome>
  readonly triggerKillSwitch: (reason?: string) => Promise<void>
  readonly replaceConnection: (nextConnectionID: string) => Promise<void>
  readonly dispose: () => Promise<void>
}

function isSubagentAttribution(attribution: CuaAttribution) {
  return attribution.isSubagent === true || Boolean(attribution.parentSessionID)
}

export function createCuaBroker(options: CuaBrokerOptions): CuaBroker {
  const platform = options.platform ?? process.platform
  let phase: BrokerPhase = "idle"
  let generation = 0
  let operationEpoch = 0
  let lease: CuaLease | undefined
  let currentStateID: string | undefined
  let inFlightActionID: string | undefined
  let inFlightAbort: AbortController | undefined

  const notSent = (
    actionID: string,
    code: CuaErrorCode,
    message: string,
    tier?: CuaActionRequest["action"]["tier"],
  ): CuaActionOutcome => ({
    ok: false,
    actionID,
    dispatchStatus: "not_sent",
    actionSent: false,
    code,
    message,
    ...(tier ? { tier } : {}),
  })

  const checkPlatformAndHelper = ():
    | { readonly ok: true; readonly helper: CuaHelperTransport }
    | { readonly ok: false; readonly code: CuaErrorCode; readonly message: string } => {
    if (platform !== "linux") {
      return {
        ok: false,
        code: "HELPER_UNAVAILABLE",
        message: `CUA helper is not implemented on platform '${platform}' during Phase 3-Spike (Linux only).`,
      }
    }
    if (!options.helper) {
      return {
        ok: false,
        code: "HELPER_UNAVAILABLE",
        message: "CUA helper process is unavailable.",
      }
    }
    return { ok: true, helper: options.helper }
  }

  const stopLease = async (reason: string, killHelper: boolean) => {
    generation++
    operationEpoch++
    phase = "stopped"
    lease = undefined
    currentStateID = undefined
    inFlightActionID = undefined
    const abort = inFlightAbort
    inFlightAbort = undefined
    abort?.abort()
    if (killHelper && options.helper) {
      await options.helper.kill().catch(() => undefined)
    }
    options.onKillSwitch?.(reason)
  }

  return {
    phase: () => phase,
    activeLease: () => lease,
    leaseGeneration: () => generation,

    acquireLease(input) {
      if (isSubagentAttribution(input.attribution)) {
        return {
          ok: false,
          code: "SUBAGENT_FORBIDDEN",
          message: "Child/subagent sessions are forbidden from acquiring desktop CUA control leases.",
        }
      }
      const env = checkPlatformAndHelper()
      if (!env.ok) return env

      // Preempt any prior lease cleanly by bumping generation and aborting any prior in-flight action.
      generation++
      operationEpoch++
      inFlightAbort?.abort()
      inFlightAbort = undefined
      inFlightActionID = undefined
      currentStateID = undefined

      lease = {
        leaseID: `lease_${crypto.randomUUID()}`,
        leaseGeneration: generation,
        connectionID: input.connectionID,
        rootSessionID: input.attribution.sessionID,
      }
      phase = "idle"
      return { ok: true, lease }
    },

    async observe(input) {
      if (isSubagentAttribution(input.attribution)) {
        return {
          ok: false,
          code: "SUBAGENT_FORBIDDEN",
          message: "Child/subagent sessions cannot observe desktop CUA targets.",
        }
      }
      const env = checkPlatformAndHelper()
      if (!env.ok) return env

      if (phase === "stopped" || !lease) {
        return {
          ok: false,
          code: "CONTROL_STOPPED",
          message: "No active CUA lease (stopped or unacquired). Acquire a new lease before observing.",
        }
      }
      if (
        lease.leaseID !== input.leaseID ||
        lease.connectionID !== input.connectionID ||
        lease.rootSessionID !== input.attribution.sessionID
      ) {
        return {
          ok: false,
          code: "CONTROL_STOPPED",
          message: "Lease, connectionID, or root session no longer matches the active CUA owner.",
        }
      }
      if (phase === "in_flight") {
        return {
          ok: false,
          code: "CONCURRENT_ACTION",
          message: "Cannot observe while another CUA action is still in flight.",
        }
      }

      const observedGeneration = lease.leaseGeneration
      const observedLeaseID = lease.leaseID
      const observedEpoch = ++operationEpoch
      try {
        const snapshot = await env.helper.observe(input.signal)
        if (!lease || lease.leaseGeneration !== observedGeneration || lease.leaseID !== observedLeaseID) {
          return {
            ok: false,
            code: "CONTROL_STOPPED",
            message: "CUA lease was stopped or preempted while observing.",
          }
        }
        if (operationEpoch !== observedEpoch) {
          return {
            ok: false,
            code: "STALE_STATE",
            message: "Observation was superseded by a newer observation or in-flight action; stale result discarded.",
          }
        }
        const stateID = `state_${crypto.randomUUID()}`
        const frameID = `frame_${crypto.randomUUID()}`
        currentStateID = stateID
        phase = "ready"
        return {
          ok: true,
          observation: {
            leaseID: observedLeaseID,
            leaseGeneration: observedGeneration,
            stateID,
            frameID,
            observedAtMs: Date.now(),
            snapshot,
          },
        }
      } catch (error) {
        return {
          ok: false,
          code: "HELPER_UNAVAILABLE",
          message: error instanceof Error ? error.message : String(error),
        }
      }
    },

    async act(request, signal) {
      const actionID = request.actionID ?? `act_${crypto.randomUUID()}`
      const tier = request.action.tier

      if (isSubagentAttribution(request.attribution)) {
        return notSent(
          actionID,
          "SUBAGENT_FORBIDDEN",
          "Child/subagent sessions are forbidden from executing desktop CUA actions.",
          tier,
        )
      }

      const env = checkPlatformAndHelper()
      if (!env.ok) {
        return notSent(actionID, env.code, env.message, tier)
      }

      if (phase === "stopped" || !lease) {
        return notSent(
          actionID,
          "CONTROL_STOPPED",
          "Desktop CUA control is stopped or no lease is active. Acquire a new lease and re-observe.",
          tier,
        )
      }

      if (
        lease.leaseID !== request.leaseID ||
        lease.connectionID !== request.connectionID ||
        lease.rootSessionID !== request.attribution.sessionID
      ) {
        return notSent(
          actionID,
          "CONTROL_STOPPED",
          "CUA lease or connection was replaced; stale caller rejected without dispatch.",
          tier,
        )
      }

      if (phase === "in_flight") {
        return notSent(
          actionID,
          "CONCURRENT_ACTION",
          `Action '${inFlightActionID ?? "unknown"}' is already in flight for this lease. Concurrent actions on the same stateID are forbidden.`,
          tier,
        )
      }

      if (phase === "unknown_outcome" || !currentStateID || currentStateID !== request.stateID) {
        return notSent(
          actionID,
          "STALE_STATE",
          phase === "unknown_outcome"
            ? "Previous action had an unknown outcome (possibly_sent). Re-observe the desktop before dispatching any further action."
            : `State '${request.stateID}' is stale or already consumed. Call observe() for a fresh stateID.`,
          tier,
        )
      }

      if (signal?.aborted) {
        return notSent(actionID, "CONTROL_STOPPED", "Action was cancelled before dispatch.", tier)
      }

      // Atomically lock stateID, advance operationEpoch (invalidating any late concurrent observe),
      // and transition Ready -> InFlight before touching the Helper.
      const boundGeneration = lease.leaseGeneration
      const boundLeaseID = lease.leaseID
      operationEpoch++
      currentStateID = undefined
      inFlightActionID = actionID
      phase = "in_flight"

      const controller = new AbortController()
      inFlightAbort = controller
      const onExternalAbort = () => controller.abort()
      signal?.addEventListener("abort", onExternalAbort, { once: true })

      let timeoutTimer: ReturnType<typeof setTimeout> | undefined
      let timedOut = false
      const timeoutMs = request.timeoutMs ?? 10_000
      if (timeoutMs > 0) {
        timeoutTimer = setTimeout(() => {
          timedOut = true
          controller.abort()
        }, timeoutMs)
      }

      try {
        const result = await env.helper.execute(actionID, request.action, controller.signal)

        // If KillSwitch, lease preemption, or connection replacement happened while this action was in flight,
        // discard the late Helper reply and report CONTROL_STOPPED.
        if (!lease || lease.leaseGeneration !== boundGeneration || lease.leaseID !== boundLeaseID) {
          return {
            ok: false,
            actionID,
            dispatchStatus: result.dispatched ? "possibly_sent" : "not_sent",
            actionSent: result.dispatched,
            code: "CONTROL_STOPPED",
            message: "CUA lease was stopped or preempted while action was in flight; late Helper result discarded.",
            tier,
          }
        }

        if (!result.dispatched) {
          // Helper failed before dispatching the action; state remains invalidated to force fresh observation.
          phase = "idle"
          return notSent(
            actionID,
            result.code ?? "HELPER_UNAVAILABLE",
            result.message ?? "Helper did not dispatch the action.",
            tier,
          )
        }

        if (!result.ok) {
          // Action was dispatched to Helper, but outcome is failure or lost response -> NEVER auto-replay.
          if (result.code === "HELPER_UNAVAILABLE" || timedOut) {
            phase = "unknown_outcome"
            return {
              ok: false,
              actionID,
              dispatchStatus: "possibly_sent",
              actionSent: true,
              code: "HELPER_UNAVAILABLE",
              message:
                result.message ??
                "Response was lost or timed out after dispatch (possibly_sent). Do NOT replay automatically; re-observe first.",
              tier,
            }
          }
          phase = "idle"
          return {
            ok: false,
            actionID,
            dispatchStatus: "sent",
            actionSent: true,
            code: result.code ?? "ACTION_FAILED",
            message: result.message ?? "Desktop action failed inside Helper.",
            tier,
            ...(result.measurement ? { measurement: result.measurement } : {}),
          }
        }

        // Helper confirmed completion -> invalidate old stateID and optionally issue a fresh stateID if snapshot returned.
        const nextStateID = result.snapshot ? `state_${crypto.randomUUID()}` : undefined
        currentStateID = nextStateID
        phase = nextStateID ? "ready" : "idle"
        return {
          ok: true,
          actionID,
          dispatchStatus: "sent",
          actionSent: true,
          tier,
          ...(nextStateID ? { nextStateID } : {}),
          ...(result.measurement ? { measurement: result.measurement } : {}),
        }
      } catch (error) {
        if (!lease || lease.leaseGeneration !== boundGeneration || lease.leaseID !== boundLeaseID) {
          return {
            ok: false,
            actionID,
            dispatchStatus: "possibly_sent",
            actionSent: true,
            code: "CONTROL_STOPPED",
            message: "CUA lease was stopped (KillSwitch or preemption) while action was in flight.",
            tier,
          }
        }
        phase = "unknown_outcome"
        return {
          ok: false,
          actionID,
          dispatchStatus: "possibly_sent",
          actionSent: true,
          code: "HELPER_UNAVAILABLE",
          message: timedOut
            ? "CUA action timed out after dispatch (possibly_sent). Do NOT replay automatically; re-observe first."
            : `CUA transport error after dispatch (possibly_sent): ${error instanceof Error ? error.message : String(error)}. Do NOT replay automatically; re-observe first.`,
          tier,
        }
      } finally {
        clearTimeout(timeoutTimer)
        signal?.removeEventListener("abort", onExternalAbort)
        if (inFlightAbort === controller) inFlightAbort = undefined
        if (inFlightActionID === actionID) inFlightActionID = undefined
      }
    },

    async triggerKillSwitch(reason = "esc_kill_switch") {
      await stopLease(reason, true)
    },

    async replaceConnection(nextConnectionID) {
      if (!lease || lease.connectionID === nextConnectionID) return
      await stopLease("connection_replaced", false)
    },

    async dispose() {
      await stopLease("broker_disposed", true)
    },
  }
}
