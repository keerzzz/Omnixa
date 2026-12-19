import { Omnixa } from "@omnixa/client/promise"
import type { JsonValue } from "@omnixa/client/promise"
import { Option, Schema } from "effect"
import { builtins } from "@omnixa/gui-extensions/main"
import { managementReadProof } from "@omnixa/plugin/package-grant"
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
import type { Database } from "../storage/database"
import { webPanelActivation, webPanelArtifact, webPanelGrant, webPanelStorage } from "../storage/schema"
import { ExtensionError } from "./error"
import { resolveAttemptBoundServerEndpoint, type AttemptBoundServerEndpoint } from "./server-endpoint"
import {
  type ManagementRpcCallResult,
  type PendingPanelProposal,
  type RawSessionContext,
  type WebPanelBridgeHost,
} from "./web-panel-bridge"
import {
  createElectronWebPanelConfirm,
  type WebPanelConfirmFn,
  type WebPanelConfirmTarget,
} from "./web-panel-confirmation"
import type { WebPanelBridge } from "./web-panel-host"
import { createWebPanelManager, type WebPanelMountHooks } from "./web-panel-manager"
import {
  createWebPanelRegistry,
  samePanelManagement,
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

function toProtocolTarget(target: WebPanelMountTargetInput): PanelMountTarget {
  return {
    serverID: target.serverID,
    serverAttempt: target.serverAttempt,
    locationDirectory: target.locationDirectory,
    ...(target.locationWorkspaceID === undefined ? {} : { locationWorkspaceID: target.locationWorkspaceID }),
    ...(target.sessionID === undefined ? {} : { sessionID: target.sessionID }),
  }
}

function toEventTarget(target: PanelMountTarget): WebPanelMountTargetInput {
  return {
    serverID: target.serverID,
    serverAttempt: target.serverAttempt,
    locationDirectory: target.locationDirectory,
    ...(target.locationWorkspaceID === undefined ? {} : { locationWorkspaceID: target.locationWorkspaceID }),
    ...(target.sessionID === undefined ? {} : { sessionID: target.sessionID }),
  }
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

function managementFailure(error: unknown): ManagementRpcCallResult {
  if (typeof error === "object" && error !== null && "_tag" in error && error._tag === "RpcError" && "type" in error) {
    if (error.type === "rpc.invalid_input")
      return { ok: false, code: "invalid_input", message: "Invalid management RPC input." }
    if (error.type === "rpc.method_not_found")
      return { ok: false, code: "invalid_input", message: "Unknown management RPC method." }
    if (error.type === "rpc.stale_target" || error.type === "rpc.unavailable") {
      return { ok: false, code: "unavailable", message: "Management binding is no longer ready.", invalidate: true }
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
}) {
  const windows = input.windows ?? defaultWindows
  const manager = createWebPanelManager(input.db, {
    reserved: (id) => builtinIds.has(id),
    confirm: input.confirm ?? createElectronWebPanelConfirm(),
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
    const expiry = setTimeout(() => registry.revokeMount(mount.mountID, "expired"), mount.expiresAt - Date.now())
    mountUnsubscribers.set(mount.mountID, () => {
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
          target: toEventTarget(proposal.target),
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
          target: toEventTarget(proposal.target),
          text: proposal.text,
        }),
      )
    },
    callManagementRpc: ({ mount, method, input, signal }) => callManagementRpc(windowID, mount, method, input, signal),
  })

  type ManagementBinding =
    | {
        readonly ok: true
        readonly management: PanelManagement
        readonly endpoint: AttemptBoundServerEndpoint
      }
    | { readonly ok: false; readonly reason: string }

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
    a.managementRead?.key === b.managementRead?.key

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
        live.grantedCapabilities.includes("management.rpc")
      )
    }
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
    if (
      signal.aborted ||
      !stillLive() ||
      !registry.isLive(mount.mountID, mount.epoch) ||
      !sameEndpoint(managementEndpoint(windowID, mount.target), before.endpoint)
    ) {
      return { ok: false, code: "unavailable", message: "Management mount is no longer active.", invalidate: true }
    }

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
        { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) },
      )
      result = { ok: true, output: response.output }
    } catch (error) {
      if (signal.aborted) return { ok: false, code: "unavailable", message: "Management RPC call timed out." }
      result = managementFailure(error)
    }

    const after = await resolveManagementBinding(windowID, mount.extensionID, mount.target, signal)
    if (
      !after.ok ||
      !sameEndpoint(after.endpoint, before.endpoint) ||
      !samePanelManagement(after.management, captured) ||
      !stillLive()
    ) {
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
      const entry: WebPanelInstalledVersion = {
        contentDigest: artifact.content_digest,
        version: artifact.version,
        manifest: manifestOpt.value,
        installedAt: artifact.installed_at,
        grantedCapabilities: [...caps],
        ...(grant?.revoked_at !== null && grant?.revoked_at !== undefined ? { revokedAt: grant.revoked_at } : {}),
        storageKeys: usage.keys,
        storageBytes: usage.bytes,
      }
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
      panels.push({
        id,
        name: representative.manifest.name,
        version: representative.version,
        slot: representative.manifest.webPanel.slot,
        title: representative.manifest.webPanel.title,
        ...(activation?.active_digest ? { activeDigest: activation.active_digest } : {}),
        ...(activation?.previous_digest ? { previousDigest: activation.previous_digest } : {}),
        enabled: activation?.enabled === 1,
        revision: activation?.revision ?? 0,
        ...(blockedReason ? { blockedReason } : {}),
        versions,
      })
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

    endpointsChanged(windowID: number) {
      for (const mount of registry.listWindowMounts(windowID)) {
        if (mount.management && !managementEndpoint(windowID, mount.target)?.managementRead) {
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
      const nextTarget = toProtocolTarget(rawTarget)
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
      const target = toProtocolTarget(rawTarget)
      const existing = currentManagementMount(windowID, extensionId)
      const binding = await resolveManagementBinding(windowID, extensionId, target)
      if (
        existing &&
        sameProtocolTarget(existing.target, target) &&
        (!binding.ok || !samePanelManagement(existing.management, binding.management))
      ) {
        registry.revokeMount(existing.mountID, binding.ok ? "management_binding_changed" : binding.reason)
      }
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
      const target = toProtocolTarget(rawTarget)
      const previous = currentManagementMount(windowID, extensionId)
      if (previous && !sameProtocolTarget(previous.target, target)) registry.revokeMount(previous.mountID, "superseded")
      const binding = await resolveManagementBinding(windowID, extensionId, target)
      if (!binding.ok) {
        if (previous) registry.revokeMount(previous.mountID, binding.reason)
        throw new ExtensionError("unavailable", { message: `Management binding is not ready: ${binding.reason}` })
      }
      if (
        manager.getActivation(extensionId)?.active_digest !== activation.active_digest ||
        manager.getActivation(extensionId)?.revision !== activation.revision
      ) {
        throw new ExtensionError("unavailable", { message: "Management activation changed during binding check." })
      }

      const existing = currentManagementMount(windowID, extensionId)
      if (
        existing &&
        existing.contentDigest === activation.active_digest &&
        existing.revision === activation.revision &&
        sameProtocolTarget(existing.target, target) &&
        samePanelManagement(existing.management, binding.management) &&
        registry.isLive(existing.mountID, existing.epoch)
      ) {
        trackMountInvalidation(existing)
        return toMountInfo(existing, lookupExactTitle(existing.extensionID, existing.contentDigest))
      }
      if (existing) registry.revokeMount(existing.mountID, "superseded")

      const mount = registry.createMount({
        extensionID: extensionId,
        contentDigest: activation.active_digest,
        revision: activation.revision,
        windowID,
        target,
        management: binding.management,
      })
      trackMountInvalidation(mount)
      return toMountInfo(mount, lookupExactTitle(mount.extensionID, mount.contentDigest))
    },

    updateTarget(windowID: number, mountID: string, rawTarget: WebPanelMountTargetInput): WebPanelMountInfo | null {
      const mount = registry.getMount(mountID)
      if (!mount || mount.windowID !== windowID) return null
      if (mount.management) return null
      closeBridge(mountID)
      const updated = registry.updateTarget(mountID, toProtocolTarget(rawTarget))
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

    handoffPort(windowID: number, mountID: string, epoch: number): { readonly granted: boolean } {
      const win = windows.getWindowById(windowID)
      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return { granted: false }
      const mount = registry.getMount(mountID)
      if (!mount || mount.windowID !== windowID || mount.epoch !== epoch) return { granted: false }

      if (mount.management) {
        if (bridges.has(mountID)) return { granted: false }
        if (!managementEndpoint(windowID, mount.target)?.managementRead) {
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
      for (const mountID of [...mountUnsubscribers.keys()]) registry.revokeMount(mountID, "disposed")
      for (const security of windowGuards.values()) {
        security.dispose()
      }
      windowGuards.clear()
    },
  }
}

export type WebPanelService = ReturnType<typeof createWebPanelService>
