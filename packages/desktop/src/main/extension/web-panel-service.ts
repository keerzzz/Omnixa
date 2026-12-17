import { Omnixa } from "@omnixa/client/promise"
import { Option, Schema } from "effect"
import { builtins } from "@omnixa/gui-extensions/main"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type {
  ExtensionEndpoint,
  WebPanelInstalledSummary,
  WebPanelInstalledVersion,
  WebPanelListResult,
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
import { PACKAGED_EXTENSION_BLOCKED } from "./manager"
import { resolveAttemptBoundServerEndpoint } from "./server-endpoint"
import { type PendingPanelProposal, type RawSessionContext, type WebPanelBridgeHost } from "./web-panel-bridge"
import {
  createElectronWebPanelConfirm,
  type WebPanelConfirmFn,
  type WebPanelConfirmTarget,
} from "./web-panel-confirmation"
import type { WebPanelBridge } from "./web-panel-host"
import { createWebPanelManager, type WebPanelMountHooks } from "./web-panel-manager"
import { createWebPanelRegistry, type PanelMount, type PanelMountTarget } from "./web-panel-protocol"
import type { WebPanelHostWindow, WebPanelServiceWindows } from "./web-panel-windows"

const decodeStoredManifest = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.WebPanelManifest), {
  onExcessProperty: "error",
})

const decodeCapabilities = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(GuiExtension.WebPanelCapability)),
)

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

const defaultWindows: WebPanelServiceWindows = {
  listMainWindows: () => [],
  getWindowById: () => null,
  onMainWindow: () => () => {},
  wireWindowSecurity: () => ({ dispose: () => {} }),
  handoffPort: () => ({ granted: false }),
}

/**
 * Host runtime owner for isolated `omnixa.gui-extension/2` Web Panels in Desktop.
 * Keeps packaged builds fail-closed (`PACKAGED_EXTENSION_BLOCKED`) until G01-c sign-off.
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
    packaged: input.packaged,
    reserved: (id) => builtinIds.has(id),
    confirm: input.confirm ?? createElectronWebPanelConfirm(),
  })

  const registry = createWebPanelRegistry(input.db, {
    packaged: input.packaged,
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
    mountUnsubscribers.set(mount.mountID, unsub)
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
  })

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

    const startup = input.packaged ? { pending: [], blocked: [] } : manager.restoreOnStartup()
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
      const blockedReason = input.packaged ? PACKAGED_EXTENSION_BLOCKED : blockedByExt.get(id)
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
      if (input.packaged) throw new ExtensionError("unavailable", { message: PACKAGED_EXTENSION_BLOCKED })
      const activation = manager.getActivation(extensionID)
      if (!activation || activation.enabled !== 1 || !activation.active_digest) {
        throw new ExtensionError("unavailable", { message: "Web panel extension is not enabled." })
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

    updateTarget(windowID: number, mountID: string, rawTarget: WebPanelMountTargetInput): WebPanelMountInfo | null {
      const mount = registry.getMount(mountID)
      if (!mount || mount.windowID !== windowID) return null
      closeBridge(mountID)
      const updated = registry.updateTarget(mountID, toProtocolTarget(rawTarget))
      if (!updated) return null
      trackMountInvalidation(updated)
      return toMountInfo(updated, lookupExactTitle(updated.extensionID, updated.contentDigest))
    },

    setHidden(windowID: number, mountID: string, hidden: boolean): WebPanelMountInfo | null {
      const mount = registry.getMount(mountID)
      if (!mount || mount.windowID !== windowID) return null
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

      closeBridge(mountID)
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
      if (!result.granted) return { granted: false }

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
      for (const mountID of [...bridges.keys()]) {
        closeBridge(mountID)
      }
      for (const security of windowGuards.values()) {
        security.dispose()
      }
      windowGuards.clear()
    },
  }
}

export type WebPanelService = ReturnType<typeof createWebPanelService>
