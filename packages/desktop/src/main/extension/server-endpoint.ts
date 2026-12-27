import type { ServerEndpoint } from "@omnixa/gui-extensions/sdk/main"
import type { ExtensionEndpoint } from "../../shared/ipc-rpc/extensions"
import { SidecarCredentials } from "../service/sidecar-credentials"

/**
 * Resolves an authoritative server endpoint (and its host-only credentials) for a window-scoped request.
 * Never exposes `Authorization` headers or sidecar secrets outside the main process.
 */
export function resolveServerEndpoint(
  servers: Map<number, readonly ExtensionEndpoint[]>,
  id: string,
  isWindowAlive: (windowID: number) => boolean = () => true,
): ServerEndpoint | undefined {
  const sidecar = SidecarCredentials.get()

  // The app's own server is known here first-hand; neither the renderer nor web panels ever hold its credential.
  if (id === "sidecar") {
    if (!sidecar) return undefined
    const authorization = SidecarCredentials.authorization(sidecar, sidecar.url)

    return { id, url: sidecar.url, headers: authorization ? { authorization } : {}, local: true }
  }

  const endpoint = [...servers]
    .reverse()
    .flatMap(([window, list]) => {
      if (isWindowAlive(window)) return list
      servers.delete(window)

      return []
    })
    .find((item) => item.id === id)

  if (!endpoint) return undefined

  const authorization = endpoint.password
    ? `Basic ${Buffer.from(`${endpoint.username ?? "omnixa"}:${endpoint.password}`).toString("base64")}`
    : SidecarCredentials.authorization(sidecar, endpoint.url)

  return {
    id,
    url: endpoint.url,
    headers: authorization ? { authorization } : {},
    local: !!sidecar && sameOrigin(endpoint.url, sidecar.url),
    username: endpoint.username,
    password: endpoint.password,
  }
}

export type AttemptBoundManagementRead = {
  readonly instance: string
  readonly key: string
  readonly directories?: readonly string[]
  /** Present for a lease-bound ordinary service; absent for the standalone pilot. */
  readonly leaseID?: string
  readonly expiresAt?: number
}

export type AttemptBoundManagementExecution = {
  readonly instance: string
  readonly leaseID: string
  readonly key: string
  readonly expiresAt: number
}

export type AttemptBoundServerEndpoint = ServerEndpoint & {
  readonly attempt: number
  /** Host-only management read credential; never exposed to the renderer. */
  readonly managementRead?: AttemptBoundManagementRead
  /** Host-only per-call execution key; only present for a lease-bound ordinary service. */
  readonly managementExecution?: AttemptBoundManagementExecution
}

function sameOrigin(a: string, b: string): boolean {
  return URL.canParse(a) && URL.canParse(b) && new URL(a).origin === new URL(b).origin
}

/**
 * Resolves an authoritative server endpoint pinned to a specific host window and connection attempt.
 * Fails closed whenever the window is gone, no matching endpoint is registered for that window, or the
 * endpoint's reported attempt is missing or differs from `input.serverAttempt`.
 */
export function resolveAttemptBoundServerEndpoint(
  servers: Map<number, readonly ExtensionEndpoint[]>,
  input: {
    readonly windowID: number
    readonly serverID: string
    readonly serverAttempt: number
  },
  isWindowAlive: (windowID: number) => boolean = () => true,
): AttemptBoundServerEndpoint | undefined {
  if (!isWindowAlive(input.windowID)) {
    servers.delete(input.windowID)

    return undefined
  }

  const endpoint = servers.get(input.windowID)?.find((item) => item.id === input.serverID)

  if (!endpoint || endpoint.attempt !== input.serverAttempt) return undefined

  const sidecar = SidecarCredentials.get()

  if (input.serverID === "sidecar") {
    if (!sidecar || !sameOrigin(endpoint.url, sidecar.url)) return undefined
    const authorization = SidecarCredentials.authorization(sidecar, sidecar.url)
    const managementRead = SidecarCredentials.managementRead(sidecar, sidecar.url)
    const managementExecution = SidecarCredentials.managementExecution(sidecar, sidecar.url)

    type EndpointDraft = Omit<AttemptBoundServerEndpoint, "managementRead" | "managementExecution"> & {
      managementRead?: AttemptBoundManagementRead
      managementExecution?: AttemptBoundManagementExecution
    }

    const resolved: EndpointDraft = {
      id: input.serverID,
      url: sidecar.url,
      headers: authorization ? { authorization } : {},
      local: true,
      attempt: endpoint.attempt,
    }

    if (managementRead) resolved.managementRead = managementRead

    if (managementExecution) resolved.managementExecution = managementExecution

    return resolved
  }

  const authorization = endpoint.password
    ? `Basic ${Buffer.from(`${endpoint.username ?? "omnixa"}:${endpoint.password}`).toString("base64")}`
    : SidecarCredentials.authorization(sidecar, endpoint.url)

  return {
    id: input.serverID,
    url: endpoint.url,
    headers: authorization ? { authorization } : {},
    local: !!sidecar && sameOrigin(endpoint.url, sidecar.url),
    username: endpoint.username,
    password: endpoint.password,
    attempt: endpoint.attempt,
  }
}
