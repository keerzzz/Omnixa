import { createHash, randomBytes, randomUUID } from "node:crypto"
import { and, eq } from "drizzle-orm"
import { Option, Schema } from "effect"
import { archivePath } from "@omnixa/plugin/package-archive"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type { Database } from "../storage/database"
import { webPanelActivation, webPanelArtifact, webPanelArtifactFile, webPanelGrant } from "../storage/schema"
import { rendererHost, rendererProtocol } from "../windows/scheme-url"
import { ExtensionError } from "./error"

export const WEB_PANEL_HOST = "ext-panel"

export const WEB_PANEL_NONCE_TTL_MS = 60 * 60 * 1000

const contentTypes = new Map(
  Object.entries({
    html: "text/html; charset=utf-8",
    htm: "text/html; charset=utf-8",
    css: "text/css; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    mjs: "text/javascript; charset=utf-8",
    json: "application/json; charset=utf-8",
    txt: "text/plain; charset=utf-8",
    svg: "image/svg+xml",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    avif: "image/avif",
    woff: "font/woff",
    woff2: "font/woff2",
    ttf: "font/ttf",
    otf: "font/otf",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    mp4: "video/mp4",
    webm: "video/webm",
    wasm: "application/wasm",
  }),
)

const decodeStoredManifest = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.WebPanelManifest), {
  onExcessProperty: "error",
})

const decodeCapabilities = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(GuiExtension.WebPanelCapability)),
)

export type PanelMountTarget = {
  readonly serverID: string
  readonly serverAttempt: number
  readonly locationDirectory: string
  readonly locationWorkspaceID?: string
  readonly sessionID?: string
}

/** Authoritative backend binding captured for a `management_page` mount. */
export type PanelManagement = {
  readonly page: string
  readonly packageID: string
  readonly pluginID: string
  readonly packageDigest: string
  readonly activationGeneration: string
  readonly registrationID: string
  readonly rpcID: string
  readonly methods: readonly string[]
}

export type PanelMount = {
  readonly mountID: string
  readonly nonce: string
  readonly extensionID: string
  readonly contentDigest: string
  readonly revision: number
  readonly windowID: number
  readonly frameTreeNodeId?: number
  readonly frameToken?: string
  readonly initialNavigationClaimed: boolean
  readonly entryPath: string
  readonly entryUrl: string
  readonly target: PanelMountTarget
  readonly epoch: number
  readonly grantedCapabilities: readonly GuiExtension.WebPanelCapability[]
  readonly expiresAt: number
  readonly hidden: boolean
  readonly portHandedOff: boolean
  readonly management?: PanelManagement
  /** Host-only lease identity captured at mount time; never sent to the renderer or the bridge. */
  readonly managementLeaseID?: string
  readonly managementLeaseExpiresAt?: number
}

export type CreatePanelMountInput = {
  readonly extensionID: string
  readonly contentDigest: string
  readonly revision: number
  readonly windowID: number
  readonly target: PanelMountTarget
  readonly management?: PanelManagement
  readonly managementLeaseID?: string
  readonly managementLeaseExpiresAt?: number
}

export type WebPanelRegistryOptions = {
  readonly isWindowAlive?: (windowID: number) => boolean
  readonly rendererDevOrigin?: string
}

type InternalMount = {
  readonly mountID: string
  nonce: string
  readonly extensionID: string
  readonly contentDigest: string
  readonly revision: number
  readonly windowID: number
  frameTreeNodeId?: number
  frameToken?: string
  initialNavigationClaimed: boolean
  readonly entryPath: string
  entryUrl: string
  target: PanelMountTarget
  epoch: number
  readonly grantedCapabilities: readonly GuiExtension.WebPanelCapability[]
  expiresAt: number
  hidden: boolean
  portHandedOff: boolean
  readonly management?: PanelManagement
  readonly managementLeaseID?: string
  readonly managementLeaseExpiresAt?: number
  readonly invalidationListeners: Set<(reason: string) => void>
}

export function isWebPanelUrl(url: string) {
  try {
    const parsed = new URL(url)

    return parsed.protocol === `${rendererProtocol}:` && parsed.host === WEB_PANEL_HOST
  } catch {
    return false
  }
}

export function buildWebPanelCsp(nonce: string, frameAncestorsOrigin: string) {
  const selfPrefix = `${rendererProtocol}://${WEB_PANEL_HOST}/${nonce}/`

  return [
    "default-src 'none'",
    `script-src ${selfPrefix}`,
    `style-src ${selfPrefix} 'unsafe-inline'`,
    `img-src ${selfPrefix} data: blob:`,
    `font-src ${selfPrefix}`,
    `media-src ${selfPrefix}`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    `frame-ancestors ${frameAncestorsOrigin}`,
  ].join("; ")
}

function sameTarget(a: PanelMountTarget, b: PanelMountTarget) {
  return (
    a.serverID === b.serverID &&
    a.serverAttempt === b.serverAttempt &&
    a.locationDirectory === b.locationDirectory &&
    a.locationWorkspaceID === b.locationWorkspaceID &&
    a.sessionID === b.sessionID
  )
}

function sameMethodSet(a: readonly string[], b: readonly string[]) {
  if (a.length !== b.length) return false
  const left = [...a].sort()
  const right = [...b].sort()

  return left.every((method, index) => method === right[index])
}

export function samePanelManagement(a: PanelManagement | undefined, b: PanelManagement | undefined): boolean {
  if (!a || !b) return a === b

  return (
    a.page === b.page &&
    a.packageID === b.packageID &&
    a.pluginID === b.pluginID &&
    a.packageDigest === b.packageDigest &&
    a.activationGeneration === b.activationGeneration &&
    a.registrationID === b.registrationID &&
    a.rpcID === b.rpcID &&
    sameMethodSet(a.methods, b.methods)
  )
}

function matchesManagement(
  manifest: {
    readonly webPanel: { readonly slot: "side_panel" | "management_page" }
    readonly management?: GuiExtension.WebPanelManagement
  },
  management: PanelManagement,
) {
  if (manifest.webPanel.slot !== "management_page") return false
  const declared = manifest.management

  if (!declared) return false

  return (
    management.page === declared.page &&
    management.packageID === declared.server.packageID &&
    management.pluginID === declared.server.id &&
    management.rpcID === declared.rpc.id &&
    sameMethodSet(management.methods, declared.rpc.methods)
  )
}

function toPublicMount(mount: InternalMount): PanelMount {
  type PublicMountDraft = Omit<PanelMount, "management" | "managementLeaseID" | "managementLeaseExpiresAt"> & {
    management?: PanelManagement
    managementLeaseID?: string
    managementLeaseExpiresAt?: number
  }

  const result: PublicMountDraft = {
    mountID: mount.mountID,
    nonce: mount.nonce,
    extensionID: mount.extensionID,
    contentDigest: mount.contentDigest,
    revision: mount.revision,
    windowID: mount.windowID,
    frameTreeNodeId: mount.frameTreeNodeId,
    frameToken: mount.frameToken,
    initialNavigationClaimed: mount.initialNavigationClaimed,
    entryPath: mount.entryPath,
    entryUrl: mount.entryUrl,
    target: { ...mount.target },
    epoch: mount.epoch,
    grantedCapabilities: mount.grantedCapabilities,
    expiresAt: mount.expiresAt,
    hidden: mount.hidden,
    portHandedOff: mount.portHandedOff,
  }

  if (mount.management) result.management = { ...mount.management, methods: [...mount.management.methods] }

  if (mount.managementLeaseID !== undefined) result.managementLeaseID = mount.managementLeaseID

  if (mount.managementLeaseExpiresAt !== undefined) result.managementLeaseExpiresAt = mount.managementLeaseExpiresAt

  return result
}

/**
 * Host-owned registry for isolated Web Panel mounts and the timed `oc://ext-panel/<nonce>/` asset handler.
 * Applies identically in development and packaged builds; every request re-checks live activation, grant, and bytes.
 */
export function createWebPanelRegistry(db: Database, options: WebPanelRegistryOptions = {}) {
  const isWindowAlive = options.isWindowAlive ?? (() => true)
  const mountsById = new Map<string, InternalMount>()
  const mountsByNonce = new Map<string, InternalMount>()

  const frameAncestorsOrigin = (() => {
    const devOrigin = options.rendererDevOrigin

    if (!devOrigin) return `${rendererProtocol}://${rendererHost}`

    try {
      const parsed = new URL(devOrigin)

      if (parsed.origin === "null") return `${rendererProtocol}://${rendererHost}`

      return `${rendererProtocol}://${rendererHost} ${parsed.origin}`
    } catch {
      return `${rendererProtocol}://${rendererHost}`
    }
  })()

  const verifyLiveActivationAndGrant = (extensionID: string, contentDigest: string, revision: number) => {
    const activation = db
      .select()
      .from(webPanelActivation)
      .where(eq(webPanelActivation.extension_id, extensionID))
      .get()

    if (
      !activation ||
      activation.enabled !== 1 ||
      activation.active_digest !== contentDigest ||
      activation.revision !== revision
    ) {
      return undefined
    }

    const artifact = db
      .select()
      .from(webPanelArtifact)
      .where(and(eq(webPanelArtifact.extension_id, extensionID), eq(webPanelArtifact.content_digest, contentDigest)))
      .get()

    if (!artifact) return undefined

    const decodedManifest = decodeStoredManifest(artifact.manifest_json)

    if (Option.isNone(decodedManifest)) return undefined
    const manifest = decodedManifest.value
    const requiredCaps = GuiExtension.normalizeWebPanelCapabilities(manifest.capabilities)

    const grant = db
      .select()
      .from(webPanelGrant)
      .where(and(eq(webPanelGrant.extension_id, extensionID), eq(webPanelGrant.content_digest, contentDigest)))
      .get()

    if (!grant || grant.revoked_at !== null) return undefined

    const decodedGranted = decodeCapabilities(grant.granted_capabilities_json)

    if (Option.isNone(decodedGranted)) return undefined
    const grantedSet = new Set(decodedGranted.value)

    if (!requiredCaps.every((cap) => grantedSet.has(cap))) return undefined

    return {
      entryPath: archivePath(manifest.webPanel.entry),
      grantedCapabilities: requiredCaps,
      manifest,
    }
  }

  const notifyInvalidated = (mount: InternalMount, reason: string) => {
    // Callbacks may subscribe or dispose listeners while an invalidation is in progress.
    const listeners = Array.from(mount.invalidationListeners)

    for (const listener of listeners) {
      listener(reason)
    }
  }

  const removeMount = (mount: InternalMount, reason: string) => {
    mountsById.delete(mount.mountID)
    mountsByNonce.delete(mount.nonce)
    notifyInvalidated(mount, reason)
    mount.invalidationListeners.clear()
  }

  const isMountUsable = (mount: InternalMount) => {
    if (mount.hidden) return false

    if (Date.now() >= mount.expiresAt) return false

    if (!isWindowAlive(mount.windowID)) return false
    const live = verifyLiveActivationAndGrant(mount.extensionID, mount.contentDigest, mount.revision)

    if (!live) return false

    if (mount.management) return matchesManagement(live.manifest, mount.management)

    return live.manifest.webPanel.slot !== "management_page"
  }

  return {
    /** Creates a new PanelMount bound to an already-committed activation revision and live grant. */
    createMount(input: CreatePanelMountInput): PanelMount {
      if (!isWindowAlive(input.windowID))
        throw new ExtensionError("aborted", { message: "Target window is unavailable." })

      const live = verifyLiveActivationAndGrant(input.extensionID, input.contentDigest, input.revision)

      if (!live) {
        throw new ExtensionError("unavailable", {
          message: "Extension digest is not actively enabled with a valid grant at the requested revision.",
        })
      }

      if (live.manifest.webPanel.slot === "management_page") {
        if (
          !input.management ||
          !matchesManagement(live.manifest, input.management) ||
          !live.grantedCapabilities.includes("management.rpc")
        ) {
          throw new ExtensionError("unavailable", {
            message: "Management mount requires a matching authoritative binding and management.rpc capability.",
          })
        }

        if (input.target.sessionID !== undefined) {
          throw new ExtensionError("input", { message: "Management mounts cannot bind a session." })
        }
      } else if (input.management) {
        throw new ExtensionError("unavailable", { message: "Side panels cannot carry a management binding." })
      }

      const mountID = randomUUID()
      const nonce = randomBytes(32).toString("hex")
      const entryUrl = `${rendererProtocol}://${WEB_PANEL_HOST}/${nonce}/${live.entryPath}`

      type MountDraft = Omit<InternalMount, "management" | "managementLeaseID" | "managementLeaseExpiresAt"> & {
        management?: PanelManagement
        managementLeaseID?: string
        managementLeaseExpiresAt?: number
      }

      const mount: MountDraft = {
        mountID,
        nonce,
        extensionID: input.extensionID,
        contentDigest: input.contentDigest,
        revision: input.revision,
        windowID: input.windowID,
        initialNavigationClaimed: false,
        entryPath: live.entryPath,
        entryUrl,
        target: { ...input.target },
        epoch: 1,
        grantedCapabilities: live.grantedCapabilities,
        expiresAt: Date.now() + WEB_PANEL_NONCE_TTL_MS,
        hidden: false,
        portHandedOff: false,
        invalidationListeners: new Set(),
      }

      if (input.management) mount.management = { ...input.management, methods: [...input.management.methods] }

      if (input.managementLeaseID !== undefined) mount.managementLeaseID = input.managementLeaseID

      if (input.managementLeaseExpiresAt !== undefined) mount.managementLeaseExpiresAt = input.managementLeaseExpiresAt

      mountsById.set(mountID, mount)
      mountsByNonce.set(nonce, mount)

      return toPublicMount(mount)
    },

    getMount(mountID: string): PanelMount | undefined {
      const mount = mountsById.get(mountID)

      return mount ? toPublicMount(mount) : undefined
    },

    listWindowMounts(windowID: number): readonly PanelMount[] {
      return Array.from(mountsById.values()).flatMap((mount) =>
        mount.windowID === windowID ? [toPublicMount(mount)] : [],
      )
    },

    listMountsByExtension(extensionID: string): readonly PanelMount[] {
      return Array.from(mountsById.values()).flatMap((mount) =>
        mount.extensionID === extensionID ? [toPublicMount(mount)] : [],
      )
    },

    isLive(mountID: string, expectedEpoch?: number): boolean {
      const mount = mountsById.get(mountID)

      if (!mount) return false

      if (expectedEpoch !== undefined && mount.epoch !== expectedEpoch) return false

      if (isMountUsable(mount)) return true

      if (Date.now() >= mount.expiresAt || !isWindowAlive(mount.windowID)) {
        removeMount(mount, "expired_or_window_closed")
      }

      return false
    },

    onInvalidated(mountID: string, listener: (reason: string) => void): () => void {
      const mount = mountsById.get(mountID)

      if (!mount) return () => undefined
      mount.invalidationListeners.add(listener)

      return () => {
        mount.invalidationListeners.delete(listener)
      }
    },

    /** Finds the live mount in a host window currently bound to a specific browser subframe. */
    findMountByFrame(windowID: number, frameTreeNodeId: number, frameToken?: string): PanelMount | undefined {
      for (const mount of mountsById.values()) {
        if (mount.windowID !== windowID) continue

        if (mount.frameTreeNodeId !== undefined && mount.frameTreeNodeId === frameTreeNodeId) {
          return toPublicMount(mount)
        }

        if (frameToken !== undefined && mount.frameToken !== undefined && mount.frameToken === frameToken) {
          return toPublicMount(mount)
        }
      }

      return undefined
    },

    /**
     * Claims the single allowed initial entry navigation for a mount in `windowID` and binds it to
     * `frameTreeNodeId`. Returns `undefined` if the frame already owns a mount or no unclaimed live
     * mount matches `url`.
     */
    claimInitialNavigation(windowID: number, url: string, frameTreeNodeId: number): PanelMount | undefined {
      for (const existing of mountsById.values()) {
        if (existing.windowID === windowID && existing.frameTreeNodeId === frameTreeNodeId) {
          return undefined
        }
      }

      for (const mount of mountsById.values()) {
        if (mount.windowID !== windowID) continue

        if (mount.hidden || mount.initialNavigationClaimed || mount.portHandedOff) continue

        if (mount.frameTreeNodeId !== undefined) continue

        if (mount.entryUrl !== url) continue

        if (!isMountUsable(mount)) continue
        mount.initialNavigationClaimed = true
        mount.frameTreeNodeId = frameTreeNodeId

        return toPublicMount(mount)
      }

      return undefined
    },

    /**
     * Single-use port handoff gate: only succeeds once per (mountID, epoch) when the verified
     * document URL matches the exact issued entry URL and the subframe identity belongs solely
     * to this mount. Subsequent load events are always rejected.
     */
    claimPortHandoff(
      mountID: string,
      epoch: number,
      loadedUrl: string,
      frameToken?: string,
      frameTreeNodeId?: number,
    ): boolean {
      const mount = mountsById.get(mountID)

      if (!mount || mount.epoch !== epoch || mount.portHandedOff) return false

      if (loadedUrl !== mount.entryUrl) return false

      if (!isMountUsable(mount)) return false

      if (frameTreeNodeId !== undefined) {
        if (mount.frameTreeNodeId !== undefined && mount.frameTreeNodeId !== frameTreeNodeId) return false

        for (const other of mountsById.values()) {
          if (
            other.mountID !== mountID &&
            other.windowID === mount.windowID &&
            other.frameTreeNodeId === frameTreeNodeId
          ) {
            return false
          }
        }

        mount.frameTreeNodeId = frameTreeNodeId
        mount.initialNavigationClaimed = true
      }

      mount.portHandedOff = true

      if (frameToken !== undefined) mount.frameToken = frameToken

      return true
    },

    /** Updates host-captured business target; revokes old nonce, rotates document URL & epoch, and closes old port. */
    updateTarget(mountID: string, nextTarget: PanelMountTarget): PanelMount | undefined {
      const mount = mountsById.get(mountID)

      if (!mount) return undefined

      if (sameTarget(mount.target, nextTarget)) return toPublicMount(mount)

      mountsByNonce.delete(mount.nonce)
      mount.target = { ...nextTarget }
      mount.frameTreeNodeId = undefined
      mount.frameToken = undefined
      mount.initialNavigationClaimed = false
      mount.epoch += 1
      mount.portHandedOff = false
      notifyInvalidated(mount, "target_changed")

      if (mount.hidden) return toPublicMount(mount)

      if (!isWindowAlive(mount.windowID)) {
        removeMount(mount, "window_closed")

        return undefined
      }

      const live = verifyLiveActivationAndGrant(mount.extensionID, mount.contentDigest, mount.revision)

      if (
        !live ||
        (mount.management
          ? !matchesManagement(live.manifest, mount.management)
          : live.manifest.webPanel.slot === "management_page")
      ) {
        removeMount(mount, "revoked")

        return undefined
      }

      const nextNonce = randomBytes(32).toString("hex")
      mount.nonce = nextNonce
      mount.entryUrl = `${rendererProtocol}://${WEB_PANEL_HOST}/${nextNonce}/${mount.entryPath}`
      mount.expiresAt = Date.now() + WEB_PANEL_NONCE_TTL_MS
      mountsByNonce.set(nextNonce, mount)

      return toPublicMount(mount)
    },

    /** Hiding immediately invalidates active ports & nonce access; showing requires fresh epoch & nonce. */
    setHidden(mountID: string, hidden: boolean): PanelMount | undefined {
      const mount = mountsById.get(mountID)

      if (!mount) return undefined

      if (mount.hidden === hidden) return toPublicMount(mount)
      mount.hidden = hidden

      if (hidden) {
        mountsByNonce.delete(mount.nonce)
        mount.frameTreeNodeId = undefined
        mount.frameToken = undefined
        mount.initialNavigationClaimed = false
        mount.epoch += 1
        mount.portHandedOff = false
        notifyInvalidated(mount, "hidden")

        return toPublicMount(mount)
      }

      const live = verifyLiveActivationAndGrant(mount.extensionID, mount.contentDigest, mount.revision)

      if (
        !live ||
        (mount.management
          ? !matchesManagement(live.manifest, mount.management)
          : live.manifest.webPanel.slot === "management_page")
      ) {
        removeMount(mount, "revoked")

        return undefined
      }

      const nextNonce = randomBytes(32).toString("hex")
      mount.nonce = nextNonce
      mount.entryUrl = `${rendererProtocol}://${WEB_PANEL_HOST}/${nextNonce}/${mount.entryPath}`
      mount.expiresAt = Date.now() + WEB_PANEL_NONCE_TTL_MS
      mount.frameTreeNodeId = undefined
      mount.frameToken = undefined
      mount.initialNavigationClaimed = false
      mount.epoch += 1
      mount.portHandedOff = false
      mountsByNonce.set(nextNonce, mount)

      return toPublicMount(mount)
    },

    revokeMount(mountID: string, reason = "revoked") {
      const mount = mountsById.get(mountID)

      if (!mount) return
      removeMount(mount, reason)
    },

    /** Immediately revokes mounts matching a subframe navigation violation in a host window. */
    revokeByNavigation(windowID: number, frameTreeNodeId?: number, frameToken?: string) {
      if (frameTreeNodeId !== undefined || frameToken !== undefined) {
        let matched = false

        const mounts = Array.from(mountsById.values())

        for (const mount of mounts) {
          if (mount.windowID !== windowID) continue
          const sameNode = frameTreeNodeId !== undefined && mount.frameTreeNodeId === frameTreeNodeId
          const sameToken = frameToken !== undefined && mount.frameToken === frameToken

          if (!sameNode && !sameToken) continue
          matched = true
          removeMount(mount, "navigation_blocked")
        }

        if (matched) return
      }

      const mounts = Array.from(mountsById.values())

      for (const mount of mounts) {
        if (mount.windowID !== windowID) continue
        removeMount(mount, "navigation_blocked")
      }
    },

    revokeWindow(windowID: number) {
      const mounts = Array.from(mountsById.values())

      for (const mount of mounts) {
        if (mount.windowID === windowID) removeMount(mount, "window_closed")
      }
    },

    revokeDigest(extensionID: string, contentDigest?: string, revision?: number) {
      const mounts = Array.from(mountsById.values())

      for (const mount of mounts) {
        if (mount.extensionID !== extensionID) continue

        if (contentDigest !== undefined && mount.contentDigest !== contentDigest) continue

        if (revision !== undefined && mount.revision !== revision) continue
        removeMount(mount, "digest_revoked")
      }
    },

    /** Serves `oc://ext-panel/<nonce>/<path>` with live activation, grant, and per-file sha256 verification. */
    serveAsset(request: Request, url: URL): Response {
      const baseHeaders = new Headers({
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      })

      if (url.host !== WEB_PANEL_HOST) return new Response(null, { status: 404, headers: baseHeaders })

      if (request.method !== "GET" && request.method !== "HEAD")
        return new Response(null, { status: 405, headers: baseHeaders })

      const rawSegments = url.pathname.slice(1).split("/")
      const nonce = rawSegments[0] ?? ""
      const mount = mountsByNonce.get(nonce)

      if (!mount) return new Response(null, { status: 404, headers: baseHeaders })

      if (mount.hidden || Date.now() >= mount.expiresAt || !isWindowAlive(mount.windowID)) {
        removeMount(mount, "expired_or_inactive")

        return new Response(null, { status: 404, headers: baseHeaders })
      }

      const live = verifyLiveActivationAndGrant(mount.extensionID, mount.contentDigest, mount.revision)

      if (!live) {
        removeMount(mount, "revoked_or_superseded")

        return new Response(null, { status: 403, headers: baseHeaders })
      }

      let assetPath: string

      try {
        const decodedRest = rawSegments.slice(1).map((segment) => decodeURIComponent(segment))
        assetPath = archivePath(decodedRest.join("/"))
      } catch {
        return new Response(null, { status: 404, headers: baseHeaders })
      }

      if (assetPath === "manifest.json") return new Response(null, { status: 404, headers: baseHeaders })

      const file = db
        .select()
        .from(webPanelArtifactFile)
        .where(
          and(
            eq(webPanelArtifactFile.extension_id, mount.extensionID),
            eq(webPanelArtifactFile.content_digest, mount.contentDigest),
            eq(webPanelArtifactFile.path, assetPath),
          ),
        )
        .get()

      if (!file) return new Response(null, { status: 404, headers: baseHeaders })

      const actualSha256 = createHash("sha256").update(file.data).digest("hex")

      if (actualSha256 !== file.sha256 || file.data.byteLength !== file.byte_length) {
        removeMount(mount, "integrity_mismatch")

        return new Response(null, { status: 500, headers: baseHeaders })
      }

      const ext = assetPath.split(".").at(-1)?.toLowerCase() ?? ""
      baseHeaders.set("Content-Type", contentTypes.get(ext) ?? "application/octet-stream")
      baseHeaders.set("Content-Security-Policy", buildWebPanelCsp(mount.nonce, frameAncestorsOrigin))
      baseHeaders.set("Content-Length", String(file.data.byteLength))

      if (request.method === "HEAD") return new Response(null, { status: 200, headers: baseHeaders })

      return new Response(new Uint8Array(file.data), { status: 200, headers: baseHeaders })
    },
  }
}

export type WebPanelRegistry = ReturnType<typeof createWebPanelRegistry>
