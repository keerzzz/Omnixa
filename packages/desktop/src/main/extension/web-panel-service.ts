import { isRpcError, Omnixa } from "@omnixa/client/promise"
import type { JsonValue } from "@omnixa/client/promise"
import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { Option, Schema, type Types } from "effect"
import { builtins } from "@omnixa/gui-extensions/main"
import {
  MANAGEMENT_EXECUTION_HEADER,
  MANAGEMENT_WRITE_TTL_MS,
  managementExecutionToken,
  managementInputDigest,
  managementMethod,
  managementReadProof,
  managementWriteToken,
  type ManagementExecutionClaims,
  type ManagementMethodPolicy,
} from "@omnixa/plugin/package-grant"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import { LocalPackage } from "@omnixa/schema/local-package"
import type {
  ExtensionEndpoint,
  WebPanelInstalledSummary,
  WebPanelInstalledVersion,
  WebPanelListResult,
  WebPanelManagementStatus,
  WebPanelMountInfo,
  WebPanelMountTargetInput,
} from "../../shared/ipc-rpc/extensions"
import {
  WebPanelApplyPrefill,
  WebPanelMountInvalidated,
  WebPanelProposalPending,
  WebPanelResized,
  WebPanelsChanged,
  type DesktopEvent,
} from "../../shared/ipc-rpc/events"
import { nativeLocale, onNativeTranslations } from "../native/translations"
import { managementBuildTrust } from "../service/management-identity"
import { SidecarCredentials } from "../service/sidecar-credentials"
import type { Database } from "../storage/database"
import { webPanelActivation, webPanelArtifact, webPanelGrant, webPanelStorage } from "../storage/schema"
import { ExtensionError } from "./error"
import { resolveAttemptBoundServerEndpoint, type AttemptBoundServerEndpoint } from "./server-endpoint"
import {
  inspectManagementOutput,
  type ManagementRpcCallResult,
  type PendingPanelProposal,
  type RawSessionContext,
  type WebPanelBridgeHost,
} from "./web-panel-bridge"
import {
  buildWebPanelConfirmDialog,
  createElectronWebPanelConfirm,
  type WebPanelConfirmFn,
  type WebPanelConfirmRequest,
  type WebPanelConfirmTarget,
} from "./web-panel-confirmation"
import type { WebPanelBridge } from "./web-panel-host"
import { createWebPanelManager, type WebPanelMountHooks } from "./web-panel-manager"
import {
  createWebPanelRegistry,
  samePanelManagement,
  type CreatePanelMountInput,
  type PanelManagement,
  type PanelMount,
  type PanelMountTarget,
} from "./web-panel-protocol"
import type { WebPanelHostWindow, WebPanelServiceWindows } from "./web-panel-windows"

const decodeStoredManifest = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.WebPanelManifest), {
  onExcessProperty: "error",
})

const decodeCapabilities = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(GuiExtension.WebPanelCapability)),
)

const decodeInventory = Schema.decodeUnknownOption(LocalPackage.Inventory)

const builtinIds: ReadonlySet<string> = new Set(builtins.map((definition) => definition.id))

type BridgeEntry = {
  readonly mountID: string
  readonly epoch: number
  readonly windowID: number
  readonly bridge: WebPanelBridge
}

function copyTarget(target: PanelMountTarget): PanelMountTarget {
  const result: Types.Mutable<PanelMountTarget> = {
    serverID: target.serverID,
    serverAttempt: target.serverAttempt,
    locationDirectory: target.locationDirectory,
  }

  if (target.locationWorkspaceID !== undefined) result.locationWorkspaceID = target.locationWorkspaceID

  if (target.sessionID !== undefined) result.sessionID = target.sessionID

  return result
}

function sameProtocolTarget(a: PanelMountTarget, b: PanelMountTarget): boolean {
  return (
    a.serverID === b.serverID &&
    a.serverAttempt === b.serverAttempt &&
    a.locationDirectory === b.locationDirectory &&
    a.locationWorkspaceID === b.locationWorkspaceID &&
    a.sessionID === b.sessionID
  )
}

function toMountInfo(mount: PanelMount, title: string): WebPanelMountInfo {
  return {
    mountID: mount.mountID,
    epoch: mount.epoch,
    entryUrl: mount.entryUrl,
    extensionID: mount.extensionID,
    contentDigest: mount.contentDigest,
    revision: mount.revision,
    title,
    grantedCapabilities: [...mount.grantedCapabilities],
  }
}

function managementFailure(cause: unknown): ManagementRpcCallResult {
  if (isRpcError(cause)) {
    if (cause.type === "rpc.invalid_input")
      return { ok: false, code: "invalid_input", message: "Invalid management RPC input." }

    if (cause.type === "rpc.method_not_found")
      return { ok: false, code: "invalid_input", message: "Unknown management RPC method." }

    if (cause.type === "rpc.stale_target" || cause.type === "rpc.unavailable") {
      return { ok: false, code: "unavailable", message: "Management binding is no longer ready.", invalidate: true }
    }

    if (cause.type === "rpc.management_authorization_required" || cause.type === "rpc.management_unauthorized") {
      return {
        ok: false,
        code: "unavailable",
        message: "Management execution authorization is no longer valid.",
        invalidate: true,
      }
    }

    if (cause.type === "rpc.management_forbidden") {
      return { ok: false, code: "unauthorized", message: "Management RPC method is not admitted for execution." }
    }
  }

  return { ok: false, code: "unavailable", message: "Management RPC call failed." }
}

function managementClient(endpoint: AttemptBoundServerEndpoint) {
  return Omnixa.make({
    baseUrl: endpoint.url,
    headers: new Headers(endpoint.headers),
    fetch: Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, redirect: "error" }),
      { preconnect: () => {} },
    ),
  })
}

/** Main-process only: native confirmation never yields a reusable grant or sends a token back to the panel. */
export async function authorizeManagementCall(input: {
  readonly policy: readonly ManagementMethodPolicy[] | undefined
  readonly execution: { readonly key: string; readonly expiresAt: number }
  readonly call: Omit<ManagementExecutionClaims, "v" | "nonce" | "expiresAt">
  readonly extensionID: string
  readonly contentDigest: string
  readonly revision: number
  readonly project: LocalPackage.Inventory["location"]["project"]
  readonly input: JsonValue | undefined
  readonly confirm: WebPanelConfirmFn
  readonly live: () => boolean
  readonly recheck: () => Promise<boolean>
}): Promise<{ readonly ok: true; readonly token: string } | Extract<ManagementRpcCallResult, { ok: false }>> {
  const stale = {
    ok: false,
    code: "unavailable",
    message: "Management authorization changed.",
    invalidate: true,
  } as const

  const execution = input.execution
  const call = input.call
  const current = () => input.live() && Date.now() < execution.expiresAt

  if (!current()) return stale
  // Previous hosts only understand v1. Only the ordinary service's separately reviewed R list admits v1.
  const scope = input.policy === undefined ? "read" : managementMethod(input.policy, call)

  if (scope === undefined) return { ok: false, code: "unauthorized", message: "Management RPC method is not admitted." }

  if (scope === "read") {
    return {
      ok: true,
      token: managementExecutionToken(execution.key, {
        ...call,
        v: 1,
        nonce: randomUUID(),
        expiresAt: Math.min(Date.now() + 30_000, execution.expiresAt),
      }),
    }
  }

  const checked = inspectManagementOutput(input.input)
  const inputDigest = managementInputDigest(input.input)

  if (!checked.ok || !inputDigest) {
    return { ok: false, code: "invalid_input", message: "Invalid management write arguments." }
  }

  const request: WebPanelConfirmRequest = {
    action: "management_write",
    extensionId: input.extensionID,
    contentDigest: input.contentDigest,
    instance: call.instance,
    project: input.project.directory,
    packageID: call.packageID,
    packageDigest: call.digest,
    rpcID: call.rpcID,
    method: call.method,
    argumentsJSON: JSON.stringify(input.input),
    target: { windowId: call.windowID, directory: call.directory, isValid: current },
  }

  const dialog = buildWebPanelConfirmDialog(request)

  // A native prompt must show every argument. Reject oversized prompts rather than confirming a prefix.
  if (Buffer.byteLength(dialog.detail) > 4096)
    return { ok: false, code: "payload_too_large", message: "Management confirmation is too large." }
  const allowed = await input.confirm(request, dialog)

  if (!current()) return stale

  if (!allowed) return { ok: false, code: "unauthorized", message: "Management write was not confirmed." }
  const confirmedAt = Date.now()
  const expiresAt = Math.min(confirmedAt + MANAGEMENT_WRITE_TTL_MS, execution.expiresAt)

  if (
    !(await input.recheck()) ||
    !current() ||
    Date.now() >= expiresAt ||
    managementInputDigest(input.input) !== inputDigest
  )
    return stale

  return {
    ok: true,
    token: managementWriteToken(execution.key, {
      ...call,
      v: 2,
      extensionID: input.extensionID,
      contentDigest: input.contentDigest,
      revision: input.revision,
      project: input.project,
      inputDigest,
      confirmedAt,
      nonce: randomUUID(),
      expiresAt,
    }),
  }
}

const defaultWindows: WebPanelServiceWindows = {
  listMainWindows: () => [],
  getWindowById: () => null,
  onMainWindow: () => () => {},
  wireWindowSecurity: () => ({ dispose: () => {} }),
  handoffPort: () => ({ granted: false }),
}

/**
 * Host runtime owner for isolated `omnixa.gui-extension/2` Web Panels in Desktop.
 * Packaged builds admit `/2` panels (no `main`) after native confirmation; legacy `/1` and Electron `main`
 * remain blocked by their own hosts. The `packaged` flag is reported for host UI context only.
 */
export function createWebPanelService(input: {
  readonly db: Database
  readonly servers: Map<number, readonly ExtensionEndpoint[]>
  readonly packaged: boolean
  readonly rendererDevOrigin?: string
  readonly windows?: WebPanelServiceWindows
  readonly confirm?: WebPanelConfirmFn
  readonly loadPackageMirror?: () => Promise<
    (location: LocalPackage.Inventory["location"], selection: LocalPackage.Selection) => boolean
  >
}) {
  const windows = input.windows ?? defaultWindows
  const confirm = input.confirm ?? createElectronWebPanelConfirm()
  const policy = input.packaged ? managementBuildTrust?.isolated?.packages : undefined

  const manager = createWebPanelManager(input.db, {
    reserved: (id) => builtinIds.has(id),
    confirm,
  })

  const registry = createWebPanelRegistry(input.db, {
    rendererDevOrigin: input.rendererDevOrigin,
    isWindowAlive: (windowID) => {
      const win = windows.getWindowById(windowID)

      return !!win && !win.isDestroyed() && !win.webContents.isDestroyed()
    },
  })

  const bridges = new Map<string, BridgeEntry>()
  const mountUnsubscribers = new Map<string, () => void>()
  const windowGuards = new Map<number, { readonly dispose: () => void }>()

  // A management page can outlive its iframe. Remember the backend the user last opened in this window.
  type WindowChoice = { digest: string; version: string }

  const choices = new Map<number, Map<string, WindowChoice>>()
  let currentTheme = "dark"
  let disposed = false

  const broadcast = (event: DesktopEvent) => {
    for (const win of windows.listMainWindows()) {
      windows.emitEvent?.(win, event)
    }
  }

  const emitToWindow = (windowID: number, event: DesktopEvent) => {
    const win = windows.getWindowById(windowID)

    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
    windows.emitEvent?.(win, event)
  }

  const closeBridge = (mountID: string) => {
    const entry = bridges.get(mountID)

    if (entry) {
      bridges.delete(mountID)
      entry.bridge.dispose("unmounted")
    }

    const unsub = mountUnsubscribers.get(mountID)

    if (unsub) {
      mountUnsubscribers.delete(mountID)
      unsub()
    }
  }

  const trackMountInvalidation = (mount: PanelMount) => {
    const existing = mountUnsubscribers.get(mount.mountID)

    if (existing && mount.management) return

    if (existing) existing()

    const unsub = registry.onInvalidated(mount.mountID, (reason) => {
      closeBridge(mount.mountID)
      emitToWindow(
        mount.windowID,
        new WebPanelMountInvalidated({
          mountID: mount.mountID,
          epoch: mount.epoch,
          reason,
        }),
      )
    })

    if (!mount.management) {
      mountUnsubscribers.set(mount.mountID, unsub)

      return
    }

    const handshake = setTimeout(() => {
      if (!bridges.get(mount.mountID)?.bridge.ready) registry.revokeMount(mount.mountID, "handshake_timeout")
    }, 30_000)

    const expiresAt =
      mount.managementLeaseExpiresAt === undefined
        ? mount.expiresAt
        : Math.min(mount.expiresAt, mount.managementLeaseExpiresAt)

    const expiry = setTimeout(
      () => registry.revokeMount(mount.mountID, "expired"),
      Math.max(0, Math.min(expiresAt - Date.now(), 2_147_483_647)),
    )

    // A backend can exit while the panel is idle, without closing the service connection.
    // Recheck only this mount, with at most one read in flight and no management RPC.
    const lifetime = new AbortController()

    const check = async () => {
      const binding = await resolveManagementBinding(
        mount.windowID,
        mount.extensionID,
        mount.target,
        AbortSignal.any([lifetime.signal, AbortSignal.timeout(30_000)]),
      ).catch(() => ({ ok: false, reason: "binding_query_failed" }) as const)

      if (lifetime.signal.aborted) return
      validateManagementMount(mount, binding)

      if (!lifetime.signal.aborted) timer = setTimeout(check, 5_000)
    }

    let timer = setTimeout(check, 5_000)
    mountUnsubscribers.set(mount.mountID, () => {
      lifetime.abort()
      clearTimeout(timer)
      clearTimeout(handshake)
      clearTimeout(expiry)
      unsub()
    })
  }

  const wireWindow = (win: WebPanelHostWindow) => {
    if (disposed || win.isDestroyed() || windowGuards.has(win.id)) return
    const windowID = win.id

    const security = windows.wireWindowSecurity(win, registry, {
      onNavigationBlocked: () => broadcast(new WebPanelsChanged()),
    })

    windowGuards.set(windowID, security)
    win.once("closed", () => {
      windowGuards.delete(windowID)
      choices.delete(windowID)

      for (const [mountID, entry] of bridges.entries()) {
        if (entry.windowID === windowID) closeBridge(mountID)
      }

      security.dispose()
    })
  }

  for (const win of windows.listMainWindows()) {
    wireWindow(win)
  }

  const stopMainWindowWatch = windows.onMainWindow(wireWindow)

  const stopLocaleWatch = onNativeTranslations(() => {
    const locale = nativeLocale()

    for (const entry of bridges.values()) {
      entry.bridge.pushEvent("locale", locale)
    }
  })

  // A reconnected or disconnected service invalidates management mounts whose credentials changed.
  // Mounts are not lease-bound when the standalone pilot supplies a plain management credential; those
  // must keep working across ordinary sidecar credential republishes.
  const stopCredentialWatch = SidecarCredentials.subscribe(() => {
    if (disposed) return

    for (const win of windows.listMainWindows()) {
      for (const mount of registry.listWindowMounts(win.id)) {
        if (!mount.management) continue
        const endpoint = managementEndpoint(win.id, mount.target)

        if (mount.managementLeaseID === undefined) {
          if (!endpoint?.managementRead) registry.revokeMount(mount.mountID, "endpoint_unavailable")
          continue
        }

        if (!endpoint?.managementRead || !mountLeaseMatches(mount, endpoint) || !leaseReady(endpoint)) {
          registry.revokeMount(mount.mountID, "endpoint_unavailable")
        }
      }
    }
  })

  const confirmTarget = (windowID: number, directory: string): WebPanelConfirmTarget => ({
    windowId: windowID,
    directory,
    isValid: () => {
      if (disposed) return false
      const win = windows.getWindowById(windowID)

      return !!win && !win.isDestroyed() && !win.webContents.isDestroyed()
    },
  })

  const lifecycleHooks: WebPanelMountHooks = {
    teardown: (descriptor) => {
      registry.revokeDigest(descriptor.extensionId, descriptor.contentDigest, descriptor.revision)
    },
  }

  const readSessionContext = async (
    windowID: number,
    target: PanelMountTarget,
    maxMessages: number,
  ): Promise<RawSessionContext | undefined> => {
    if (!target.sessionID) return undefined

    const resolveCurrent = () =>
      resolveAttemptBoundServerEndpoint(
        input.servers,
        {
          windowID,
          serverID: target.serverID,
          serverAttempt: target.serverAttempt,
        },
        (id) => {
          const win = windows.getWindowById(id)

          return !!win && !win.isDestroyed() && !win.webContents.isDestroyed()
        },
      )

    const endpoint = resolveCurrent()

    if (!endpoint) return undefined

    const headers = new Headers(endpoint.headers)

    const client = Omnixa.make({
      baseUrl: endpoint.url,
      headers,
    })

    const [sessionInfo, messagesResponse] = await Promise.all([
      client.session.get({ sessionID: target.sessionID }),
      client.message.list({ sessionID: target.sessionID, limit: maxMessages, order: "desc" }),
    ])

    // Post-fetch re-verification: drop response if the endpoint attempt, URL, or credential changed in flight.
    const postEndpoint = resolveCurrent()

    if (
      !postEndpoint ||
      postEndpoint.attempt !== endpoint.attempt ||
      postEndpoint.url !== endpoint.url ||
      postEndpoint.headers.authorization !== endpoint.headers.authorization
    ) {
      return undefined
    }

    if (sessionInfo.id !== target.sessionID) return undefined

    if (sessionInfo.location.directory !== target.locationDirectory) return undefined

    const chronological = [...messagesResponse.data].reverse()

    const messages = chronological.flatMap((msg) => {
      if (msg.type === "user") {
        return [{ id: msg.id, role: "user", text: msg.text }]
      }

      if (msg.type === "assistant") {
        const text = msg.content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n")

        return text ? [{ id: msg.id, role: "assistant", text }] : []
      }

      return []
    })

    return {
      sessionID: sessionInfo.id,
      title: sessionInfo.title ?? "",
      directory: sessionInfo.location.directory,
      messages,
    }
  }

  const buildBridgeHost = (windowID: number): WebPanelBridgeHost => ({
    getTheme: () => currentTheme,
    getLocale: () => nativeLocale(),
    onResize: (mountID, height) => {
      emitToWindow(windowID, new WebPanelResized({ mountID, height }))
    },
    onProposalPending: (proposal: PendingPanelProposal) => {
      emitToWindow(
        windowID,
        new WebPanelProposalPending({
          proposalID: proposal.proposalID,
          mountID: proposal.mountID,
          epoch: proposal.epoch,
          extensionID: proposal.extensionID,
          contentDigest: proposal.contentDigest,
          target: copyTarget(proposal.target),
          kind: proposal.kind,
          text: proposal.text,
        }),
      )
    },
    readSessionContext: (target, maxMessages) => readSessionContext(windowID, target, maxMessages),
    applyPrefillProposal: (proposal) => {
      emitToWindow(
        windowID,
        new WebPanelApplyPrefill({
          mountID: proposal.mountID,
          epoch: proposal.epoch,
          extensionID: proposal.extensionID,
          target: copyTarget(proposal.target),
          text: proposal.text,
        }),
      )
    },
    callManagementRpc: ({ mount, method, input, signal }) => callManagementRpc(windowID, mount, method, input, signal),
  })

  type ManagementBinding =
    | {
        readonly ok: true
        readonly location: LocalPackage.Inventory["location"]
        readonly management: PanelManagement
        readonly version: string
        readonly endpoint: AttemptBoundServerEndpoint
      }
    | { readonly ok: false; readonly reason: string }

  const leaseBinding = (endpoint: AttemptBoundServerEndpoint) =>
    leaseBound(endpoint)
      ? { leaseID: endpoint.managementRead?.leaseID, expiresAt: endpoint.managementRead?.expiresAt }
      : { leaseID: undefined, expiresAt: undefined }

  const mountLeaseMatches = (mount: PanelMount, endpoint: AttemptBoundServerEndpoint) =>
    mount.managementLeaseID === undefined
      ? !leaseBound(endpoint)
      : endpoint.managementRead?.leaseID === mount.managementLeaseID &&
        endpoint.managementRead?.expiresAt === mount.managementLeaseExpiresAt

  const managementEndpoint = (windowID: number, target: PanelMountTarget) =>
    resolveAttemptBoundServerEndpoint(
      input.servers,
      { windowID, serverID: target.serverID, serverAttempt: target.serverAttempt },
      (id) => {
        const win = windows.getWindowById(id)

        return !disposed && !!win && !win.isDestroyed() && !win.webContents.isDestroyed()
      },
    )

  const sameEndpoint = (a: AttemptBoundServerEndpoint | undefined, b: AttemptBoundServerEndpoint) =>
    a?.attempt === b.attempt &&
    a.url === b.url &&
    a.headers.authorization === b.headers.authorization &&
    a.managementRead?.instance === b.managementRead?.instance &&
    a.managementRead?.key === b.managementRead?.key &&
    a.managementRead?.leaseID === b.managementRead?.leaseID &&
    a.managementRead?.expiresAt === b.managementRead?.expiresAt &&
    a.managementExecution?.instance === b.managementExecution?.instance &&
    a.managementExecution?.leaseID === b.managementExecution?.leaseID &&
    a.managementExecution?.key === b.managementExecution?.key &&
    a.managementExecution?.expiresAt === b.managementExecution?.expiresAt

  const leaseBound = (endpoint: AttemptBoundServerEndpoint) =>
    endpoint.managementRead?.leaseID !== undefined || endpoint.managementRead?.expiresAt !== undefined

  /** A lease-bound handoff is valid only while its lease identity, keys, and expiry all still match. */
  const leaseReady = (endpoint: AttemptBoundServerEndpoint) => {
    if (!leaseBound(endpoint)) return true
    const read = endpoint.managementRead
    const execution = endpoint.managementExecution

    if (
      read === undefined ||
      read.leaseID === undefined ||
      read.expiresAt === undefined ||
      read.expiresAt <= Date.now() ||
      execution === undefined ||
      execution.instance !== read.instance ||
      execution.leaseID !== read.leaseID ||
      execution.expiresAt !== read.expiresAt
    )
      return false
    const sidecar = SidecarCredentials.get()
    const currentRead = SidecarCredentials.managementRead(sidecar, endpoint.url)
    const currentExecution = SidecarCredentials.managementExecution(sidecar, endpoint.url)

    return (
      currentRead?.instance === read.instance &&
      currentRead.key === read.key &&
      currentRead.leaseID === read.leaseID &&
      currentRead.expiresAt === read.expiresAt &&
      currentExecution?.instance === execution.instance &&
      currentExecution.leaseID === execution.leaseID &&
      currentExecution.key === execution.key &&
      currentExecution.expiresAt === execution.expiresAt
    )
  }

  const managementMethodsEqual = (left: readonly string[], right: readonly string[]) => {
    if (left.length !== right.length || left.length === 0 || new Set(left).size !== left.length) return false
    const rightSet = new Set(right)

    if (rightSet.size !== right.length) return false

    return left.every((method) => rightSet.has(method))
  }

  /**
   * Resolves the authoritative backend binding for a `management_page` target: one read-only
   * binding view query on the attempt-bound endpoint, checked against the installed `/2` manifest.
   * Never exposes credentials, response headers, or raw backend errors.
   */
  const resolveManagementBinding = async (
    windowID: number,
    extensionId: string,
    target: PanelMountTarget,
    signal?: AbortSignal,
  ): Promise<ManagementBinding> => {
    const activation = manager.getActivation(extensionId)

    if (!activation || activation.enabled !== 1 || !activation.active_digest) {
      return { ok: false, reason: "management_not_enabled" }
    }

    const surface = manager.managementSurface(extensionId, activation.active_digest)

    if (!surface) {
      return { ok: false, reason: "not_management_page" }
    }

    if (!target.locationDirectory) return { ok: false, reason: "target_not_captured" }

    if (target.locationWorkspaceID !== undefined) return { ok: false, reason: "workspace_not_supported" }

    if (target.sessionID !== undefined) return { ok: false, reason: "session_target_not_supported" }

    const endpoint = managementEndpoint(windowID, target)

    if (!endpoint) return { ok: false, reason: "endpoint_unavailable" }
    const read = endpoint.managementRead

    if (!read) return { ok: false, reason: "management_read_unavailable" }

    if (!leaseReady(endpoint)) return { ok: false, reason: "management_lease_unavailable" }

    const lifecycle = SidecarCredentials.get()?.lifecycle
    const matchesLocal = lifecycle ? await input.loadPackageMirror?.().catch(() => undefined) : undefined

    if (
      lifecycle &&
      (!matchesLocal ||
        lifecycle.instance !== read.instance ||
        lifecycle.leaseID !== read.leaseID ||
        SidecarCredentials.get()?.lifecycle !== lifecycle ||
        !leaseReady(endpoint))
    )
      return { ok: false, reason: "management_mirror_unavailable" }
    const client = managementClient(endpoint)
    let response: unknown

    try {
      response = await client.server.localPackageBinding(
        { instance: read.instance, directory: target.locationDirectory },
        {
          signal: signal ?? AbortSignal.timeout(30_000),
          headers: {
            "x-omnixa-management-proof": managementReadProof(read.key, {
              instance: read.instance,
              directory: target.locationDirectory,
            }),
          },
        },
      )
    } catch {
      return { ok: false, reason: "binding_query_failed" }
    }

    if (signal?.aborted || !sameEndpoint(managementEndpoint(windowID, target), endpoint)) {
      return { ok: false, reason: "endpoint_unavailable" }
    }

    if (!leaseReady(endpoint)) return { ok: false, reason: "management_lease_unavailable" }
    const current = manager.getActivation(extensionId)

    if (
      current?.enabled !== 1 ||
      current.active_digest !== activation.active_digest ||
      current.revision !== activation.revision
    ) {
      return { ok: false, reason: "activation_changed" }
    }

    const decoded = decodeInventory(response)

    if (Option.isNone(decoded)) return { ok: false, reason: "binding_query_failed" }
    const inventory = decoded.value

    if (inventory.instance !== read.instance || inventory.location.directory !== target.locationDirectory) {
      return { ok: false, reason: "binding_location_mismatch" }
    }

    const selection = inventory.packages.find(
      (candidate) => candidate.selected.id === surface.server.packageID && candidate.enabled,
    )

    if (!selection) return { ok: false, reason: "backend_package_unavailable" }

    if (
      lifecycle &&
      (SidecarCredentials.get()?.lifecycle !== lifecycle || !matchesLocal?.(inventory.location, selection))
    )
      return { ok: false, reason: "management_mirror_mismatch" }

    if (selection.selected.management?.rpc !== surface.rpc.id) {
      return { ok: false, reason: "backend_management_rpc_mismatch" }
    }

    const packageDigest = selection.selected.digest

    const serverPackage = inventory.serverPackages?.find(
      (candidate) =>
        candidate.id === surface.server.packageID &&
        candidate.serverID === surface.server.id &&
        candidate.digest === packageDigest,
    )

    if (!serverPackage) return { ok: false, reason: "backend_package_unavailable" }

    if (serverPackage.status !== "active") {
      if (serverPackage.status === "failed" && serverPackage.error?.startsWith("management_registration_changed")) {
        return { ok: false, reason: "management_registration_changed" }
      }

      return { ok: false, reason: "backend_package_not_active" }
    }

    if (!serverPackage.activationGeneration) return { ok: false, reason: "activation_generation_missing" }

    if (!serverPackage.registrationID) return { ok: false, reason: "management_registration_changed" }

    if (serverPackage.managementRpc !== surface.rpc.id) {
      return { ok: false, reason: "backend_management_rpc_mismatch" }
    }

    if (!serverPackage.methods || !managementMethodsEqual(serverPackage.methods, surface.rpc.methods)) {
      return { ok: false, reason: "management_methods_mismatch" }
    }

    if (!inventory.active?.includes(packageDigest)) {
      return { ok: false, reason: "backend_package_not_active" }
    }

    return {
      ok: true,
      endpoint,
      location: inventory.location,
      version: selection.selected.version,
      management: {
        page: surface.page,
        packageID: surface.server.packageID,
        pluginID: surface.server.id,
        packageDigest,
        activationGeneration: serverPackage.activationGeneration,
        registrationID: serverPackage.registrationID,
        rpcID: surface.rpc.id,
        methods: [...surface.rpc.methods],
      },
    }
  }

  const validateManagementMount = (mount: PanelMount, binding: ManagementBinding) => {
    if (
      !binding.ok ||
      !samePanelManagement(mount.management, binding.management) ||
      !mountLeaseMatches(mount, binding.endpoint)
    ) {
      registry.revokeMount(mount.mountID, binding.ok ? "management_binding_changed" : binding.reason)
    }
  }

  const currentManagementMount = (windowID: number, extensionId: string) =>
    registry.listWindowMounts(windowID).find((mount) => mount.extensionID === extensionId && mount.management)

  const callManagementRpc = async (
    windowID: number,
    mount: PanelMount,
    method: string,
    rpcInput: JsonValue | undefined,
    signal: AbortSignal,
  ): Promise<ManagementRpcCallResult> => {
    const captured = mount.management

    if (!captured) return { ok: false, code: "unauthorized", message: "This mount is not a management page." }

    if (!mount.grantedCapabilities.includes("management.rpc")) {
      return { ok: false, code: "unauthorized", message: "Missing management.rpc capability." }
    }

    if (!captured.methods.includes(method)) {
      return { ok: false, code: "unauthorized", message: "Method is not declared in management.rpc.methods." }
    }

    const stillLive = () => {
      const live = registry.getMount(mount.mountID)

      return (
        !!live &&
        live.windowID === windowID &&
        live.epoch === mount.epoch &&
        live.extensionID === mount.extensionID &&
        live.contentDigest === mount.contentDigest &&
        live.revision === mount.revision &&
        sameProtocolTarget(live.target, mount.target) &&
        samePanelManagement(live.management, captured) &&
        live.managementLeaseID === mount.managementLeaseID &&
        live.managementLeaseExpiresAt === mount.managementLeaseExpiresAt &&
        live.grantedCapabilities.includes("management.rpc")
      )
    }

    const leaseUsable = (endpoint: AttemptBoundServerEndpoint) =>
      !leaseBound(endpoint) ||
      (mount.managementLeaseID !== undefined &&
        endpoint.managementRead?.leaseID === mount.managementLeaseID &&
        mount.managementLeaseExpiresAt !== undefined &&
        mount.managementLeaseExpiresAt > Date.now() &&
        endpoint.managementRead?.expiresAt === mount.managementLeaseExpiresAt &&
        leaseReady(endpoint))

    if (!stillLive() || !registry.isLive(mount.mountID, mount.epoch)) {
      return { ok: false, code: "unavailable", message: "Management mount is no longer active." }
    }

    const before = await resolveManagementBinding(windowID, mount.extensionID, mount.target, signal)

    if (!before.ok || !samePanelManagement(before.management, captured)) {
      return {
        ok: false,
        code: "unavailable",
        message: "Management binding is no longer ready.",
        invalidate: true,
      }
    }

    const execution = before.endpoint.managementExecution

    const live = () =>
      !signal.aborted &&
      stillLive() &&
      registry.isLive(mount.mountID, mount.epoch) &&
      sameEndpoint(managementEndpoint(windowID, mount.target), before.endpoint) &&
      leaseUsable(before.endpoint)

    const recheck = async () => {
      const current = await resolveManagementBinding(windowID, mount.extensionID, mount.target, signal)

      return (
        current.ok &&
        sameEndpoint(current.endpoint, before.endpoint) &&
        isDeepStrictEqual(current.location, before.location) &&
        samePanelManagement(current.management, captured) &&
        live()
      )
    }

    const proof =
      execution === undefined || !leaseBound(before.endpoint)
        ? undefined
        : await authorizeManagementCall({
            policy,
            confirm,
            live,
            recheck,
            execution,
            input: rpcInput,
            extensionID: mount.extensionID,
            contentDigest: mount.contentDigest,
            revision: mount.revision,
            project: before.location.project,
            call: {
              instance: execution.instance,
              leaseID: execution.leaseID,
              windowID,
              mountID: mount.mountID,
              epoch: mount.epoch,
              serverAttempt: mount.target.serverAttempt,
              directory: mount.target.locationDirectory,
              packageID: captured.packageID,
              digest: captured.packageDigest,
              pluginID: captured.pluginID,
              activationGeneration: captured.activationGeneration,
              registrationID: captured.registrationID,
              rpcID: captured.rpcID,
              method,
            },
          })

    if (proof && !proof.ok) return proof

    if (!live()) {
      return { ok: false, code: "unavailable", message: "Management authorization changed.", invalidate: true }
    }

    const executionHeaders = proof ? { headers: { [MANAGEMENT_EXECUTION_HEADER]: proof.token } } : {}
    const client = managementClient(before.endpoint)
    let result: ManagementRpcCallResult

    try {
      const response = await client.rpc.call(
        {
          rpcID: captured.rpcID,
          method,
          input: rpcInput,
          managed: {
            packageID: captured.packageID,
            digest: captured.packageDigest,
            pluginID: captured.pluginID,
            activationGeneration: captured.activationGeneration,
          },
          location: { directory: mount.target.locationDirectory },
        },
        { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), ...executionHeaders },
      )

      result = { ok: true, output: response.output }
    } catch (error) {
      if (signal.aborted) return { ok: false, code: "unavailable", message: "Management RPC call timed out." }
      result = managementFailure(error)
    }

    if (!(await recheck())) {
      return {
        ok: false,
        code: "unavailable",
        message: "Management binding changed during the call; result discarded.",
        invalidate: true,
      }
    }

    return result
  }

  const lookupPanelTitle = (extensionID: string, contentDigest: string): string => {
    const row = input.db
      .select({ manifest_json: webPanelArtifact.manifest_json })
      .from(webPanelArtifact)
      .all()
      .find((item) => {
        const parsed = decodeStoredManifest(item.manifest_json)

        return Option.isSome(parsed) && parsed.value.id === extensionID
      })

    if (row) {
      const parsed = decodeStoredManifest(row.manifest_json)

      if (Option.isSome(parsed)) return parsed.value.webPanel.title
    }

    return contentDigest.slice(0, 8)
  }

  const lookupExactTitle = (extensionID: string, contentDigest: string): string => {
    const rows = input.db.select().from(webPanelArtifact).all()
    const match = rows.find((row) => row.extension_id === extensionID && row.content_digest === contentDigest)

    if (match) {
      const parsed = decodeStoredManifest(match.manifest_json)

      if (Option.isSome(parsed)) return parsed.value.webPanel.title
    }

    return lookupPanelTitle(extensionID, contentDigest)
  }

  const list = (): WebPanelListResult => {
    const artifacts = input.db.select().from(webPanelArtifact).all()
    const grants = input.db.select().from(webPanelGrant).all()
    const activations = input.db.select().from(webPanelActivation).all()
    const storageRows = input.db.select().from(webPanelStorage).all()

    const startup = manager.restoreOnStartup()
    const blockedByExt = new Map(startup.blocked.map((entry) => [entry.extensionId, entry.reason]))

    const storageByDigest = new Map<string, { keys: number; bytes: number }>()

    for (const row of storageRows) {
      const key = `${row.extension_id}\0${row.content_digest}`
      const prev = storageByDigest.get(key) ?? { keys: 0, bytes: 0 }
      storageByDigest.set(key, { keys: prev.keys + 1, bytes: prev.bytes + row.byte_length })
    }

    const grantsByDigest = new Map(grants.map((g) => [`${g.extension_id}\0${g.content_digest}`, g]))
    const activationsById = new Map(activations.map((a) => [a.extension_id, a]))

    const grouped = new Map<string, WebPanelInstalledVersion[]>()

    for (const artifact of artifacts) {
      const manifestOpt = decodeStoredManifest(artifact.manifest_json)

      if (Option.isNone(manifestOpt)) continue
      const key = `${artifact.extension_id}\0${artifact.content_digest}`
      const grant = grantsByDigest.get(key)
      const caps = grant ? Option.getOrElse(decodeCapabilities(grant.granted_capabilities_json), () => []) : []
      const usage = storageByDigest.get(key) ?? { keys: 0, bytes: 0 }

      const entry: Types.Mutable<WebPanelInstalledVersion> = {
        contentDigest: artifact.content_digest,
        version: artifact.version,
        manifest: manifestOpt.value,
        installedAt: artifact.installed_at,
        grantedCapabilities: [...caps],
        storageKeys: usage.keys,
        storageBytes: usage.bytes,
      }

      if (grant?.revoked_at !== null && grant?.revoked_at !== undefined) entry.revokedAt = grant.revoked_at

      const listForExt = grouped.get(artifact.extension_id) ?? []
      listForExt.push(entry)
      grouped.set(artifact.extension_id, listForExt)
    }

    const panels: WebPanelInstalledSummary[] = []

    for (const [id, versions] of grouped.entries()) {
      versions.sort((a, b) => b.installedAt - a.installedAt)
      const activation = activationsById.get(id)

      const activeVersion = activation?.active_digest
        ? versions.find((v) => v.contentDigest === activation.active_digest)
        : undefined

      const representative = activeVersion ?? versions[0]

      if (!representative) continue
      const blockedReason = blockedByExt.get(id)

      const panel: Types.Mutable<WebPanelInstalledSummary> = {
        id,
        name: representative.manifest.name,
        version: representative.version,
        slot: representative.manifest.webPanel.slot,
        title: representative.manifest.webPanel.title,
        enabled: activation?.enabled === 1,
        revision: activation?.revision ?? 0,
        versions,
      }

      if (activation?.active_digest) panel.activeDigest = activation.active_digest

      if (activation?.previous_digest) panel.previousDigest = activation.previous_digest

      if (blockedReason) panel.blockedReason = blockedReason
      panels.push(panel)
    }

    return {
      packaged: input.packaged,
      panels,
      startupBlocked: startup.blocked,
    }
  }

  return {
    serveAsset: (request: Request, url: URL) => registry.serveAsset(request, url),

    preview: (source: Uint8Array) => manager.preview(source),

    list,

    revokePackage(instance: string, directory: string, id?: string, digest?: string) {
      for (const win of windows.listMainWindows()) {
        for (const mount of registry.listWindowMounts(win.id)) {
          if (
            !mount.management ||
            mount.target.locationDirectory !== directory ||
            (id && mount.management.packageID !== id) ||
            (digest && mount.management.packageDigest !== digest)
          )
            continue

          if (managementEndpoint(win.id, mount.target)?.managementRead?.instance === instance)
            registry.revokeMount(mount.mountID, "endpoint_unavailable")
        }
      }
    },

    endpointsChanged(windowID: number) {
      for (const mount of registry.listWindowMounts(windowID)) {
        if (!mount.management) continue
        const endpoint = managementEndpoint(windowID, mount.target)

        if (!endpoint?.managementRead || !mountLeaseMatches(mount, endpoint) || !leaseReady(endpoint)) {
          registry.revokeMount(mount.mountID, "endpoint_unavailable")
        }
      }
    },

    async install(windowID: number, directory: string, source: Uint8Array) {
      const result = await manager.install(source, confirmTarget(windowID, directory))
      broadcast(new WebPanelsChanged())

      return {
        extensionId: result.extensionId,
        contentDigest: result.contentDigest,
        version: result.version,
      }
    },

    async authorize(windowID: number, directory: string, extensionId: string, contentDigest: string) {
      const result = await manager.authorize(extensionId, contentDigest, confirmTarget(windowID, directory))
      broadcast(new WebPanelsChanged())

      return {
        extensionId: result.extensionId,
        contentDigest: result.contentDigest,
        grantedCapabilities: [...result.capabilities],
      }
    },

    async enable(windowID: number, directory: string, extensionId: string, contentDigest: string, authorize?: boolean) {
      const target = confirmTarget(windowID, directory)

      const result = authorize
        ? await manager.authorizeAndEnable(extensionId, contentDigest, target, lifecycleHooks)
        : await manager.enable(extensionId, contentDigest, target, lifecycleHooks)

      broadcast(new WebPanelsChanged())

      return result
    },

    async disable(extensionId: string) {
      await manager.disable(extensionId, lifecycleHooks)
      broadcast(new WebPanelsChanged())
    },

    async revoke(extensionId: string, contentDigest: string) {
      await manager.revoke(extensionId, contentDigest, lifecycleHooks)
      registry.revokeDigest(extensionId, contentDigest)
      broadcast(new WebPanelsChanged())
    },

    async remove(extensionId: string, contentDigest?: string) {
      await manager.remove(extensionId, contentDigest, lifecycleHooks)
      registry.revokeDigest(extensionId, contentDigest)
      broadcast(new WebPanelsChanged())
    },

    async migrateStorage(
      windowID: number,
      directory: string,
      extensionId: string,
      fromDigest: string,
      toDigest: string,
    ) {
      const result = await manager.migrateStorage(extensionId, fromDigest, toDigest, confirmTarget(windowID, directory))
      broadcast(new WebPanelsChanged())

      return result
    },

    previewPurgeStorage: (extensionId: string, contentDigest: string) =>
      manager.previewPurgeStorage(extensionId, contentDigest),

    async purgeStorage(windowID: number, directory: string, extensionId: string, contentDigest: string) {
      const result = await manager.purgeStorage(extensionId, contentDigest, confirmTarget(windowID, directory))
      broadcast(new WebPanelsChanged())

      return result
    },

    mount(windowID: number, extensionID: string, rawTarget: WebPanelMountTargetInput): WebPanelMountInfo {
      const activation = manager.getActivation(extensionID)

      if (!activation || activation.enabled !== 1 || !activation.active_digest) {
        throw new ExtensionError("unavailable", { message: "Web panel extension is not enabled." })
      }

      if (currentManagementMount(windowID, extensionID)) {
        throw new ExtensionError("unavailable", {
          message: "Management pages must be opened through the management mount entry.",
        })
      }

      const nextTarget = copyTarget(rawTarget)
      const existing = registry.listWindowMounts(windowID).find((candidate) => candidate.extensionID === extensionID)

      if (existing) {
        if (existing.contentDigest === activation.active_digest && existing.revision === activation.revision) {
          if (existing.hidden) {
            const shown = registry.setHidden(existing.mountID, false)

            if (shown) {
              const title = lookupExactTitle(shown.extensionID, shown.contentDigest)

              if (!sameProtocolTarget(shown.target, nextTarget)) {
                const updated = registry.updateTarget(shown.mountID, nextTarget)

                if (updated) {
                  trackMountInvalidation(updated)

                  return toMountInfo(updated, title)
                }
              }

              trackMountInvalidation(shown)

              return toMountInfo(shown, title)
            }
          } else if (!sameProtocolTarget(existing.target, nextTarget)) {
            const updated = registry.updateTarget(existing.mountID, nextTarget)

            if (updated) {
              trackMountInvalidation(updated)

              return toMountInfo(updated, lookupExactTitle(updated.extensionID, updated.contentDigest))
            }
          } else if (registry.isLive(existing.mountID, existing.epoch)) {
            trackMountInvalidation(existing)

            return toMountInfo(existing, lookupExactTitle(existing.extensionID, existing.contentDigest))
          }
        }

        registry.revokeMount(existing.mountID, "superseded")
      }

      const mount = registry.createMount({
        extensionID,
        contentDigest: activation.active_digest,
        revision: activation.revision,
        windowID,
        target: nextTarget,
      })

      trackMountInvalidation(mount)

      return toMountInfo(mount, lookupExactTitle(mount.extensionID, mount.contentDigest))
    },

    async managementStatus(
      windowID: number,
      extensionId: string,
      rawTarget: WebPanelMountTargetInput,
    ): Promise<WebPanelManagementStatus> {
      const target = copyTarget(rawTarget)
      const existing = currentManagementMount(windowID, extensionId)
      const binding = await resolveManagementBinding(windowID, extensionId, target)

      if (existing && sameProtocolTarget(existing.target, target)) validateManagementMount(existing, binding)

      if (!binding.ok) return { available: false, reason: binding.reason }

      return { available: true, managementPage: binding.management.page, rpcID: binding.management.rpcID }
    },

    async mountManagement(
      windowID: number,
      extensionId: string,
      rawTarget: WebPanelMountTargetInput,
    ): Promise<WebPanelMountInfo> {
      const activation = manager.getActivation(extensionId)

      if (!activation || activation.enabled !== 1 || !activation.active_digest) {
        throw new ExtensionError("unavailable", { message: "Management extension is not enabled." })
      }

      const target = copyTarget(rawTarget)
      const previous = currentManagementMount(windowID, extensionId)

      if (previous && !sameProtocolTarget(previous.target, target)) registry.revokeMount(previous.mountID, "superseded")
      const binding = await resolveManagementBinding(windowID, extensionId, target)

      if (!binding.ok) {
        if (previous) registry.revokeMount(previous.mountID, binding.reason)
        throw new ExtensionError("unavailable", { message: `Management binding is not ready: ${binding.reason}` })
      }

      const selected = choices.get(windowID)?.get(extensionId)

      if (selected && selected.digest !== binding.management.packageDigest) {
        if (previous) registry.revokeMount(previous.mountID, "management_binding_changed")

        const request: WebPanelConfirmRequest = {
          action: "management_switch",
          extensionId,
          packageID: binding.management.packageID,
          fromVersion: selected.version,
          fromDigest: selected.digest,
          toVersion: binding.version,
          toDigest: binding.management.packageDigest,
          target: confirmTarget(windowID, target.locationDirectory),
        }

        if (!(await confirm(request, buildWebPanelConfirmDialog(request))))
          throw new ExtensionError("aborted", { message: "Management version switch canceled." })
        const current = await resolveManagementBinding(windowID, extensionId, target)

        if (
          !current.ok ||
          !request.target.isValid() ||
          choices.get(windowID)?.get(extensionId) !== selected ||
          !samePanelManagement(current.management, binding.management) ||
          !sameEndpoint(current.endpoint, binding.endpoint)
        )
          throw new ExtensionError("unavailable", { message: "Management selection changed during confirmation." })
      }

      if (
        manager.getActivation(extensionId)?.active_digest !== activation.active_digest ||
        manager.getActivation(extensionId)?.revision !== activation.revision
      ) {
        throw new ExtensionError("unavailable", { message: "Management activation changed during binding check." })
      }

      const lease = leaseBinding(binding.endpoint)
      const existing = currentManagementMount(windowID, extensionId)

      if (
        existing &&
        existing.contentDigest === activation.active_digest &&
        existing.revision === activation.revision &&
        sameProtocolTarget(existing.target, target) &&
        samePanelManagement(existing.management, binding.management) &&
        existing.managementLeaseID === lease.leaseID &&
        existing.managementLeaseExpiresAt === lease.expiresAt &&
        registry.isLive(existing.mountID, existing.epoch)
      ) {
        trackMountInvalidation(existing)

        return toMountInfo(existing, lookupExactTitle(existing.extensionID, existing.contentDigest))
      }

      if (existing) registry.revokeMount(existing.mountID, "superseded")

      const mountInput: Omit<CreatePanelMountInput, "managementLeaseID" | "managementLeaseExpiresAt"> & {
        managementLeaseID?: string
        managementLeaseExpiresAt?: number
      } = {
        extensionID: extensionId,
        contentDigest: activation.active_digest,
        revision: activation.revision,
        windowID,
        target,
        management: binding.management,
      }

      if (lease.leaseID !== undefined) mountInput.managementLeaseID = lease.leaseID

      if (lease.expiresAt !== undefined) mountInput.managementLeaseExpiresAt = lease.expiresAt

      const mount = registry.createMount(mountInput)

      const versions = choices.get(windowID) ?? new Map<string, WindowChoice>()
      versions.set(extensionId, { digest: binding.management.packageDigest, version: binding.version })
      choices.set(windowID, versions)
      trackMountInvalidation(mount)

      return toMountInfo(mount, lookupExactTitle(mount.extensionID, mount.contentDigest))
    },

    updateTarget(windowID: number, mountID: string, rawTarget: WebPanelMountTargetInput): WebPanelMountInfo | null {
      const mount = registry.getMount(mountID)

      if (!mount || mount.windowID !== windowID) return null

      if (mount.management) return null
      closeBridge(mountID)
      const updated = registry.updateTarget(mountID, copyTarget(rawTarget))

      if (!updated) return null
      trackMountInvalidation(updated)

      return toMountInfo(updated, lookupExactTitle(updated.extensionID, updated.contentDigest))
    },

    setHidden(windowID: number, mountID: string, hidden: boolean): WebPanelMountInfo | null {
      const mount = registry.getMount(mountID)

      if (!mount || mount.windowID !== windowID) return null

      if (mount.management) return null

      if (hidden) closeBridge(mountID)
      const updated = registry.setHidden(mountID, hidden)

      if (!updated || updated.hidden) return null
      trackMountInvalidation(updated)

      return toMountInfo(updated, lookupExactTitle(updated.extensionID, updated.contentDigest))
    },

    async reportMountFailure(
      windowID: number,
      directory: string,
      extensionId: string,
      contentDigest: string,
      revision: number,
      reason: string,
    ) {
      const result = await manager.reportMountFailure(
        extensionId,
        contentDigest,
        revision,
        confirmTarget(windowID, directory),
        reason,
        lifecycleHooks,
      )

      broadcast(new WebPanelsChanged())

      return result
    },

    unmount(windowID: number, mountID: string) {
      const mount = registry.getMount(mountID)

      if (!mount || mount.windowID !== windowID) return
      closeBridge(mountID)
      registry.revokeMount(mountID, "unmounted")
    },

    handoffPort(windowID: number, mountID: string, epoch: number) {
      const win = windows.getWindowById(windowID)

      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return { granted: false }
      const mount = registry.getMount(mountID)

      if (!mount || mount.windowID !== windowID || mount.epoch !== epoch) return { granted: false }

      if (mount.management) {
        if (bridges.has(mountID)) return { granted: false }
        const endpoint = managementEndpoint(windowID, mount.target)

        if (!endpoint?.managementRead || !mountLeaseMatches(mount, endpoint) || !leaseReady(endpoint)) {
          registry.revokeMount(mountID, "endpoint_unavailable")

          return { granted: false }
        }
      } else closeBridge(mountID)

      const result = windows.handoffPort({
        win,
        registry,
        mountID,
        epoch,
        bridgeDeps: {
          registry,
          manager,
          host: buildBridgeHost(windowID),
        },
      })

      if (!result.granted) {
        if (mount.management) registry.revokeMount(mountID, "port_handoff_rejected")

        return { granted: false }
      }

      bridges.set(mountID, { mountID, epoch, windowID, bridge: result.bridge })
      trackMountInvalidation(mount)

      return { granted: true }
    },

    async confirmProposal(windowID: number, mountID: string, epoch: number, proposalID: string) {
      const entry = bridges.get(mountID)

      if (!entry || entry.windowID !== windowID || entry.epoch !== epoch) {
        return { applied: false, reason: "stale_mount_or_target" }
      }

      return entry.bridge.confirmProposal(proposalID)
    },

    notifyHost(inputHost: { readonly theme?: string; readonly locale?: string }) {
      if (inputHost.theme && inputHost.theme !== currentTheme) {
        currentTheme = inputHost.theme

        for (const entry of bridges.values()) {
          entry.bridge.pushEvent("theme", currentTheme)
        }
      }

      if (inputHost.locale) {
        for (const entry of bridges.values()) {
          entry.bridge.pushEvent("locale", inputHost.locale)
        }
      }
    },

    dispose() {
      disposed = true
      stopMainWindowWatch()
      stopLocaleWatch()
      stopCredentialWatch()

      for (const mountID of mountUnsubscribers.keys()) registry.revokeMount(mountID, "disposed")

      for (const security of windowGuards.values()) {
        security.dispose()
      }

      windowGuards.clear()
      choices.clear()
    },
  }
}

export type WebPanelService = ReturnType<typeof createWebPanelService>
