export * as SidecarCredentials from "./sidecar-credentials"

import type { LifecycleSession } from "@omnixa/plugin/package-lifecycle"
import type { ServerReadyData } from "../../shared/ipc-contract"

export type ManagementRead = {
  readonly instance: string
  readonly key: string
  readonly directories?: readonly string[]
  /** Present for a lease-bound ordinary-service handoff; absent for the standalone pilot. */
  readonly leaseID?: string
  readonly expiresAt?: number
}

export type ManagementExecution = {
  readonly instance: string
  readonly leaseID: string
  readonly key: string
  readonly expiresAt: number
}

export type Data = ServerReadyData & {
  password: string | null
  lifecycle?: LifecycleSession
  managementRead?: ManagementRead
  managementExecution?: ManagementExecution
}

export type Change = {
  readonly previous: Data | undefined
  readonly current: Data | undefined
}

// The renderer talks to the sidecar without an Authorization header; the main process adds it from
// here so GET requests stay CORS-simple and skip the preflight round trip. Both the initial connection
// and every reconnect publish the current endpoint.
let current: Data | undefined

const listeners = new Set<(change: Change) => void>()

function publish(previous: Data | undefined, next: Data | undefined) {
  if (previous === next) return

  // Subscriptions changed during a notification take effect on the next publication.
  const snapshot = Array.from(listeners)

  for (const listener of snapshot) listener({ previous, current: next })
}

export function set(data: Data) {
  const previous = current
  current = data
  publish(previous, current)
}

export function clear(owner: Data) {
  if (current !== owner) return
  const previous = current
  current = undefined
  publish(previous, current)
}

export function get() {
  return current
}

/** Observe endpoint and management credential changes. Returns the unsubscribe function. */
export function subscribe(listener: (change: Change) => void) {
  listeners.add(listener)

  return () => listeners.delete(listener)
}

/** What the renderer learns about the sidecar: its origin, never its credential. */
export function ready(data: Data): ServerReadyData {
  return { url: data.url }
}

/** The Basic credential for a request to the sidecar origin, or undefined for any other URL. */
export function authorization(sidecar: Data | undefined, url: string) {
  if (!sidecar?.password || !URL.canParse(url)) return undefined

  if (new URL(url).origin !== sidecar.url) return undefined

  return `Basic ${Buffer.from(`omnixa:${sidecar.password}`).toString("base64")}`
}

/** The host-only management binding read credential for the sidecar origin, never the renderer. */
export function managementRead(sidecar: Data | undefined, url: string): ManagementRead | undefined {
  if (!sidecar?.managementRead || !URL.canParse(url)) return undefined

  if (new URL(url).origin !== sidecar.url) return undefined

  return sidecar.managementRead
}

/** The host-only per-call execution key for the sidecar origin, never the renderer or the bridge. */
export function managementExecution(sidecar: Data | undefined, url: string): ManagementExecution | undefined {
  if (!sidecar?.managementExecution || !URL.canParse(url)) return undefined

  if (new URL(url).origin !== sidecar.url) return undefined

  return sidecar.managementExecution
}
