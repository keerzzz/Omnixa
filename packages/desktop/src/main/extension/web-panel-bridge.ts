import { randomUUID } from "node:crypto"
import { Option, Predicate, Schema } from "effect"
import type { JsonValue } from "@omnixa/client/promise"
import type { GuiExtension } from "@omnixa/schema/gui-extension"
import { ExtensionError } from "./error"
import type { WebPanelManager } from "./web-panel-manager"
import {
  samePanelManagement,
  type PanelMount,
  type PanelMountTarget,
  type WebPanelRegistry,
} from "./web-panel-protocol"

export const WEB_PANEL_BRIDGE_LIMITS = {
  maxFrameBytes: 256 * 1024,
  maxIdChars: 128,
  maxInFlight: 8,
  maxRequestsPerSecond: 30,
  maxContextMessages: 20,
  maxMessageChars: 4_000,
  maxTotalContextChars: 32_000,
  maxTitleChars: 512,
  maxDirectoryChars: 4_096,
  maxSessionIdChars: 256,
  maxThemeChars: 128,
  maxLocaleChars: 64,
  maxProposalChars: 8_000,
  maxResizeHeight: 10_000,
  maxManagementOutputBytes: 256 * 1024,
  maxManagementJsonDepth: 64,
  managementTimeoutMs: 30_000,
} as const

export type BridgeErrorCode =
  | "unauthorized"
  | "invalid_input"
  | "invalid_output"
  | "payload_too_large"
  | "rate_limited"
  | "unavailable"

export type BridgeMethod =
  | "host.ready"
  | "host.resize"
  | "session.context.read"
  | "session.intent.propose"
  | "panel.storage.get"
  | "panel.storage.set"
  | "panel.storage.delete"
  | "management.rpc.call"

export type BridgeResponse =
  | {
      readonly mountID: string
      readonly epoch: number
      readonly id: string
      readonly ok: true
      readonly result: unknown
    }
  | {
      readonly mountID: string
      readonly epoch: number
      readonly id: string
      readonly ok: false
      readonly error: {
        readonly code: BridgeErrorCode
        readonly message: string
      }
    }

export type BridgeEvent = {
  readonly mountID: string
  readonly epoch: number
  readonly event: "theme" | "locale" | "session.context" | "revoked"
  readonly payload: unknown
}

// Electron wraps the data while Node sends the raw structured clone, including malformed frames.
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- SAFETY: validate the untrusted clone before dispatch.
type PortListener = (eventOrData: unknown) => void

export type BridgePort = {
  postMessage(message: BridgeEvent | BridgeResponse): void
  close(): void
  start?: () => void
  addEventListener?: (type: "message", listener: (event: { readonly data: unknown }) => void) => void
  removeEventListener?: (type: "message", listener: (event: { readonly data: unknown }) => void) => void
  // Compatible with both Electron MessagePortMain (`event: { data, ports }`) and Node worker_threads MessagePort (`data`).
  on?: (event: "message", listener: PortListener) => void
  off?: (event: "message", listener: PortListener) => void
}

export type RawSessionMessage = {
  readonly id: string
  readonly role: string
  readonly text: string
}

export type RawSessionContext = {
  readonly sessionID: string
  readonly title: string
  readonly directory: string
  readonly messages: readonly RawSessionMessage[]
}

export type BoundedSessionContext = {
  readonly sessionID: string
  readonly title: string
  readonly directory: string
  readonly messages: readonly {
    readonly id: string
    readonly role: "user" | "assistant"
    readonly text: string
  }[]
}

export type PendingPanelProposal = {
  readonly proposalID: string
  readonly mountID: string
  readonly epoch: number
  readonly extensionID: string
  readonly contentDigest: string
  readonly target: PanelMountTarget
  readonly kind: "prefill_prompt"
  readonly text: string
}

export type WebPanelBridgeHost = {
  readonly getTheme: () => string
  readonly getLocale: () => string
  readonly onResize?: (mountID: string, height: number) => void
  readonly onProposalPending?: (proposal: PendingPanelProposal) => void
  readonly readSessionContext?: (
    target: PanelMountTarget,
    maxMessages: number,
  ) => Promise<RawSessionContext | undefined> | RawSessionContext | undefined
  readonly applyPrefillProposal?: (proposal: PendingPanelProposal) => Promise<void> | void
  /**
   * Authoritative host-side `management.rpc.call` execution for a bound management mount.
   * Returns the raw RPC output; the bridge validates it as bounded JSON without credential fields.
   */
  readonly callManagementRpc?: (input: {
    readonly mount: PanelMount
    readonly method: string
    readonly input?: JsonValue
    readonly signal: AbortSignal
  }) => Promise<ManagementRpcCallResult>
}

export type ManagementRpcCallResult =
  | { readonly ok: true; readonly output?: unknown }
  | {
      readonly ok: false
      readonly code: BridgeErrorCode
      readonly message: string
      /** True when the authoritative binding changed and the host must revoke this mount after replying. */
      readonly invalidate?: boolean
    }

const normalizedCredentialKeys = new Set([
  "authorization",
  "proxyauthorization",
  "password",
  "passwd",
  "token",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "secret",
  "clientsecret",
  "cookie",
  "setcookie",
  "apikey",
  "privatekey",
])

function isPlainJsonObject(value: unknown): value is object {
  if (!Predicate.isObject(value)) return false
  const prototype = Object.getPrototypeOf(value)

  return prototype === Object.prototype || prototype === null
}

function isJsonValue(value: unknown, depth: number, active: Set<object>, output = false): value is JsonValue {
  if (value === null || Predicate.isBoolean(value) || Predicate.isString(value)) return true

  if (Predicate.isNumber(value)) return Number.isFinite(value)

  if (depth > WEB_PANEL_BRIDGE_LIMITS.maxManagementJsonDepth || !Predicate.isObjectOrArray(value)) return false

  if (active.has(value)) return false
  active.add(value)

  const ok = Array.isArray(value)
    ? value.every((item) => isJsonValue(item, depth + 1, active, output))
    : isPlainJsonObject(value) &&
      Object.entries(value).every(
        ([key, item]) =>
          !(output && normalizedCredentialKeys.has(key.toLowerCase().replaceAll(/[-_]/g, ""))) &&
          isJsonValue(item, depth + 1, active, output),
      )

  active.delete(value)

  return ok
}

/** Validates an untrusted `management.rpc.call` input as bounded JSON before host dispatch. */
function inspectManagementInput(
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- SAFETY: raw panel input is validated here before dispatch.
  value: unknown,
):
  | { readonly ok: true; readonly value: JsonValue | undefined }
  | { readonly ok: false; readonly code: "invalid_input" | "payload_too_large" } {
  if (value === undefined) return { ok: true, value: undefined }

  if (!isJsonValue(value, 0, new Set())) return { ok: false, code: "invalid_input" }
  const bytes = Buffer.byteLength(JSON.stringify(value) ?? "", "utf8")

  if (bytes > WEB_PANEL_BRIDGE_LIMITS.maxFrameBytes) return { ok: false, code: "payload_too_large" }

  return { ok: true, value }
}

/** Validates an RPC output as bounded JSON with no known credential field names, before it reaches the iframe. */
export function inspectManagementOutput(
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- SAFETY: raw RPC results must pass bounded JSON and credential checks here.
  value: unknown,
):
  | { readonly ok: true; readonly value: JsonValue | undefined }
  | { readonly ok: false; readonly code: "invalid_output" | "payload_too_large" } {
  if (value === undefined) return { ok: true, value }

  if (!isJsonValue(value, 0, new Set(), true)) return { ok: false, code: "invalid_output" }

  if (Buffer.byteLength(JSON.stringify(value), "utf8") > WEB_PANEL_BRIDGE_LIMITS.maxManagementOutputBytes) {
    return { ok: false, code: "payload_too_large" }
  }

  return { ok: true, value }
}

const BridgeMethodSchema = Schema.Literals([
  "host.ready",
  "host.resize",
  "session.context.read",
  "session.intent.propose",
  "panel.storage.get",
  "panel.storage.set",
  "panel.storage.delete",
  "management.rpc.call",
])

const BridgeRequestSchema = Schema.Struct({
  mountID: Schema.String.check(Schema.isMinLength(1)),
  epoch: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  method: BridgeMethodSchema,
  params: Schema.optional(Schema.Unknown),
})

const ResizeParamsSchema = Schema.Struct({
  height: Schema.Number.check(
    Schema.isFinite(),
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(WEB_PANEL_BRIDGE_LIMITS.maxResizeHeight),
  ),
})

const ContextReadParamsSchema = Schema.Struct({
  maxMessages: Schema.optional(
    Schema.Number.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(WEB_PANEL_BRIDGE_LIMITS.maxContextMessages),
    ),
  ),
})

const IntentProposeParamsSchema = Schema.Struct({
  kind: Schema.Literal("prefill_prompt"),
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(WEB_PANEL_BRIDGE_LIMITS.maxProposalChars)),
})

const StorageKeyParamsSchema = Schema.Struct({
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
})

const StorageSetParamsSchema = Schema.Struct({
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  value: Schema.Json,
})

const ManagementRpcCallParamsSchema = Schema.Struct({
  method: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(128),
    Schema.makeFilter<string>((value) => !/[\u0000-\u001f\u007f]/.test(value), {
      message: "management.rpc.call method must not contain control characters",
    }),
  ),
  input: Schema.optional(Schema.Unknown),
})

const RawSessionContextSchema = Schema.Struct({
  sessionID: Schema.String,
  title: Schema.String,
  directory: Schema.String,
  messages: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      role: Schema.String,
      text: Schema.String,
    }),
  ),
})

const ThemePayloadSchema = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(WEB_PANEL_BRIDGE_LIMITS.maxThemeChars),
)

const LocalePayloadSchema = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(WEB_PANEL_BRIDGE_LIMITS.maxLocaleChars),
)

const decodeRequest = Schema.decodeUnknownOption(BridgeRequestSchema, { onExcessProperty: "error" })

const decodeResize = Schema.decodeUnknownOption(ResizeParamsSchema, { onExcessProperty: "error" })

const decodeContextRead = Schema.decodeUnknownOption(ContextReadParamsSchema, { onExcessProperty: "error" })

const decodeIntentPropose = Schema.decodeUnknownOption(IntentProposeParamsSchema, { onExcessProperty: "error" })

const decodeStorageKey = Schema.decodeUnknownOption(StorageKeyParamsSchema, { onExcessProperty: "error" })

const decodeStorageSet = Schema.decodeUnknownOption(StorageSetParamsSchema, { onExcessProperty: "error" })

const decodeManagementRpcCall = Schema.decodeUnknownOption(ManagementRpcCallParamsSchema, {
  onExcessProperty: "error",
})

const decodeRawSessionContext = Schema.decodeUnknownOption(RawSessionContextSchema, { onExcessProperty: "error" })

const decodeThemePayload = Schema.decodeUnknownOption(ThemePayloadSchema)

const decodeLocalePayload = Schema.decodeUnknownOption(LocalePayloadSchema)

const decodeRawId = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(WEB_PANEL_BRIDGE_LIMITS.maxIdChars)),
  }),
)

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- SAFETY: cap raw structured clones before decoding requests.
function frameByteLength(raw: unknown): number | undefined {
  try {
    const encoded = JSON.stringify(raw)

    if (encoded === undefined) return undefined

    return Buffer.byteLength(encoded, "utf8")
  } catch {
    return undefined
  }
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

function boundSessionContext(raw: RawSessionContext, maxMessages: number): BoundedSessionContext {
  const limit = Math.min(maxMessages, WEB_PANEL_BRIDGE_LIMITS.maxContextMessages)
  const messages: { readonly id: string; readonly role: "user" | "assistant"; readonly text: string }[] = []
  let totalChars = 0

  for (const item of raw.messages) {
    if (messages.length >= limit) break

    if (item.role !== "user" && item.role !== "assistant") continue
    const remaining = WEB_PANEL_BRIDGE_LIMITS.maxTotalContextChars - totalChars

    if (remaining <= 0) break
    const boundedText = item.text.slice(0, Math.min(WEB_PANEL_BRIDGE_LIMITS.maxMessageChars, remaining))
    totalChars += boundedText.length
    messages.push({
      id: item.id.slice(0, WEB_PANEL_BRIDGE_LIMITS.maxIdChars),
      role: item.role,
      text: boundedText,
    })
  }

  return {
    sessionID: raw.sessionID.slice(0, WEB_PANEL_BRIDGE_LIMITS.maxSessionIdChars),
    title: raw.title.slice(0, WEB_PANEL_BRIDGE_LIMITS.maxTitleChars),
    directory: raw.directory.slice(0, WEB_PANEL_BRIDGE_LIMITS.maxDirectoryChars),
    messages,
  }
}

/**
 * Host-side allowlisted MessageChannel bridge for a single (mountID, epoch) binding.
 * Enforces frame schema, size/concurrency/rate quotas, capability checks, dual-end async epoch checks,
 * target-bound proposals, and immediate port closure upon mount invalidation.
 */
export function attachWebPanelBridge(
  port: BridgePort,
  mountID: string,
  epoch: number,
  deps: {
    readonly registry: WebPanelRegistry
    readonly manager: Pick<WebPanelManager, "storageGet" | "storageSet" | "storageDelete">
    readonly host: WebPanelBridgeHost
  },
) {
  let closed = false
  let ready = false
  let inFlight = 0
  const requestTimestamps: number[] = []
  const proposals = new Map<string, PendingPanelProposal>()
  const managementControllers = new Set<AbortController>()

  const safePost = (frame: BridgeResponse | BridgeEvent): boolean => {
    if (closed) return false
    const bytes = frameByteLength(frame)

    if (bytes === undefined || bytes > WEB_PANEL_BRIDGE_LIMITS.maxFrameBytes) {
      if ("id" in frame) {
        const fallback: BridgeResponse = {
          mountID,
          epoch,
          id: frame.id.slice(0, WEB_PANEL_BRIDGE_LIMITS.maxIdChars),
          ok: false,
          error: {
            code: "payload_too_large",
            message: `Outbound frame exceeds ${WEB_PANEL_BRIDGE_LIMITS.maxFrameBytes} bytes.`,
          },
        }

        try {
          port.postMessage(fallback)
        } catch {
          // Ignore postMessage failure if the remote end already disconnected.
        }
      }

      return false
    }

    try {
      port.postMessage(frame)

      return true
    } catch {
      // Ignore postMessage failure if the remote end already disconnected.
      return false
    }
  }

  const sendError = (id: string, code: BridgeErrorCode, message: string) => {
    safePost({
      mountID,
      epoch,
      id,
      ok: false,
      error: { code, message },
    })
  }

  const sendOk = (id: string, result: Schema.JsonObject | BoundedSessionContext) => {
    return safePost({
      mountID,
      epoch,
      id,
      ok: true,
      result,
    })
  }

  const getLiveMount = (): PanelMount | undefined => {
    if (closed) return undefined

    if (!deps.registry.isLive(mountID, epoch)) return undefined

    return deps.registry.getMount(mountID)
  }

  const hasCapability = (mount: PanelMount, capability: GuiExtension.WebPanelCapability) =>
    mount.grantedCapabilities.includes(capability)

  const handleMessage = async (event: { readonly data: unknown }) => {
    if (closed) return
    const raw = event.data
    const rawId = () => Option.match(decodeRawId(raw), { onNone: () => "", onSome: (frame) => frame.id })
    const bytes = frameByteLength(raw)

    if (bytes === undefined) {
      sendError(rawId(), "invalid_input", "Message frame is not JSON-serializable.")

      return
    }

    if (bytes > WEB_PANEL_BRIDGE_LIMITS.maxFrameBytes) {
      sendError(rawId(), "payload_too_large", `Frame exceeds ${WEB_PANEL_BRIDGE_LIMITS.maxFrameBytes} bytes.`)

      return
    }

    const decoded = decodeRequest(raw)

    if (Option.isNone(decoded)) {
      sendError(rawId(), "invalid_input", "Invalid bridge request frame.")

      return
    }

    const request = decoded.value

    if (request.mountID !== mountID || request.epoch !== epoch) {
      sendError(request.id, "unauthorized", "Stale or mismatched mount identity.")

      return
    }

    const now = Date.now()

    while (requestTimestamps.length > 0 && now - requestTimestamps[0] >= 1_000) {
      requestTimestamps.shift()
    }

    if (requestTimestamps.length >= WEB_PANEL_BRIDGE_LIMITS.maxRequestsPerSecond) {
      sendError(request.id, "rate_limited", "Bridge request rate limit exceeded.")

      return
    }

    if (inFlight >= WEB_PANEL_BRIDGE_LIMITS.maxInFlight) {
      sendError(request.id, "rate_limited", "Too many concurrent in-flight bridge requests.")

      return
    }

    const mount = getLiveMount()

    if (!mount) {
      sendError(request.id, "unavailable", "Panel mount is no longer active.")
      dispose("inactive")

      return
    }

    requestTimestamps.push(now)
    inFlight += 1

    try {
      await dispatchRequest(request, mount)
    } catch {
      if (getLiveMount()) {
        sendError(request.id, "unavailable", "Host handler failed.")
      }
    } finally {
      inFlight -= 1
    }
  }

  const dispatchRequest = async (
    request: {
      readonly id: string
      readonly method: BridgeMethod
      readonly params?: unknown
    },
    mount: PanelMount,
  ) => {
    if (request.method === "host.ready") {
      const params = request.params

      if (params !== undefined && (!isPlainJsonObject(params) || Object.keys(params).length !== 0)) {
        sendError(request.id, "invalid_input", "host.ready takes no parameters.")

        if (mount.management) deps.registry.revokeMount(mountID, "handshake_failed")

        return
      }

      ready = sendOk(request.id, {
        theme: deps.host.getTheme(),
        locale: deps.host.getLocale(),
        capabilities: mount.grantedCapabilities,
      })

      if (!ready && mount.management) deps.registry.revokeMount(mountID, "handshake_failed")

      return
    }

    if (request.method === "host.resize") {
      const parsed = decodeResize(request.params)

      if (Option.isNone(parsed)) {
        sendError(request.id, "invalid_input", "Invalid height parameter.")

        return
      }

      deps.host.onResize?.(mount.mountID, parsed.value.height)
      sendOk(request.id, { ok: true })

      return
    }

    if (request.method === "session.context.read") {
      if (!hasCapability(mount, "session.context.read")) {
        sendError(request.id, "unauthorized", "Missing session.context.read capability.")

        return
      }

      const parsed = decodeContextRead(request.params ?? {})

      if (Option.isNone(parsed)) {
        sendError(request.id, "invalid_input", "Invalid session.context.read parameters.")

        return
      }

      if (!deps.host.readSessionContext) {
        sendError(request.id, "unavailable", "Session context provider is unavailable.")

        return
      }

      const capturedTarget = { ...mount.target }
      const maxMessages = parsed.value.maxMessages ?? WEB_PANEL_BRIDGE_LIMITS.maxContextMessages
      const rawContext = await deps.host.readSessionContext(capturedTarget, maxMessages)

      // Post-await dual verification: drop response if mount, epoch, target, or grant changed in flight.
      const latestMount = getLiveMount()

      if (
        !latestMount ||
        !sameTarget(latestMount.target, capturedTarget) ||
        !hasCapability(latestMount, "session.context.read")
      ) {
        sendError(request.id, "unavailable", "Mount target or authorization changed during context read.")

        return
      }

      if (!rawContext || rawContext.sessionID !== capturedTarget.sessionID) {
        sendError(request.id, "unavailable", "Bound session context is unavailable.")

        return
      }

      sendOk(request.id, boundSessionContext(rawContext, maxMessages))

      return
    }

    if (request.method === "session.intent.propose") {
      if (!hasCapability(mount, "session.intent.propose")) {
        sendError(request.id, "unauthorized", "Missing session.intent.propose capability.")

        return
      }

      const parsed = decodeIntentPropose(request.params)

      if (Option.isNone(parsed)) {
        sendError(request.id, "invalid_input", "Invalid session.intent.propose parameters.")

        return
      }

      const proposalID = randomUUID()

      const proposal: PendingPanelProposal = {
        proposalID,
        mountID: mount.mountID,
        epoch: mount.epoch,
        extensionID: mount.extensionID,
        contentDigest: mount.contentDigest,
        target: { ...mount.target },
        kind: parsed.value.kind,
        text: parsed.value.text,
      }

      proposals.set(proposalID, proposal)
      deps.host.onProposalPending?.(proposal)
      sendOk(request.id, {
        proposalID,
        status: "pending_user_confirmation",
      })

      return
    }

    if (request.method === "management.rpc.call") {
      const management = mount.management

      if (!management) {
        sendError(request.id, "unauthorized", "This mount is not a management page.")

        return
      }

      if (!hasCapability(mount, "management.rpc")) {
        sendError(request.id, "unauthorized", "Missing management.rpc capability.")

        return
      }

      if (!ready) {
        sendError(request.id, "unavailable", "Management page handshake is incomplete.")

        return
      }

      const parsed = decodeManagementRpcCall(request.params)

      if (Option.isNone(parsed)) {
        sendError(request.id, "invalid_input", "Invalid management.rpc.call parameters.")

        return
      }

      const method = parsed.value.method

      if (!management.methods.includes(method)) {
        sendError(request.id, "unauthorized", "Method is not declared in management.rpc.methods.")

        return
      }

      const input = parsed.value.input
      const checkedInput = inspectManagementInput(input)

      if (!checkedInput.ok) {
        sendError(
          request.id,
          checkedInput.code,
          checkedInput.code === "payload_too_large"
            ? "Management RPC input exceeds the size limit."
            : "Management RPC input must be bounded JSON.",
        )

        return
      }

      if (!deps.host.callManagementRpc) {
        sendError(request.id, "unavailable", "Management RPC provider is unavailable.")

        return
      }

      const captured = {
        mountID: mount.mountID,
        epoch: mount.epoch,
        extensionID: mount.extensionID,
        contentDigest: mount.contentDigest,
        revision: mount.revision,
        target: { ...mount.target },
        management: { ...management, methods: [...management.methods] },
      }

      const controller = new AbortController()
      managementControllers.add(controller)
      const timeout = setTimeout(() => controller.abort(), WEB_PANEL_BRIDGE_LIMITS.managementTimeoutMs)

      try {
        const result = await deps.host.callManagementRpc({
          mount,
          method,
          input: checkedInput.value,
          signal: controller.signal,
        })

        const latest = getLiveMount()

        if (
          !latest ||
          latest.mountID !== captured.mountID ||
          latest.epoch !== captured.epoch ||
          latest.extensionID !== captured.extensionID ||
          latest.contentDigest !== captured.contentDigest ||
          latest.revision !== captured.revision ||
          !sameTarget(latest.target, captured.target) ||
          !latest.management ||
          !samePanelManagement(latest.management, captured.management) ||
          !hasCapability(latest, "management.rpc") ||
          !latest.management.methods.includes(method)
        ) {
          sendError(request.id, "unavailable", "Management binding changed during the call; result discarded.")
          dispose("binding_changed")

          return
        }

        if (!result.ok) {
          sendError(request.id, result.code, result.message)

          if (result.invalidate) {
            dispose("binding_changed")
            deps.registry.revokeMount(mount.mountID, "management_binding_changed")
          }

          return
        }

        const checkedOutput = inspectManagementOutput(result.output)

        if (!checkedOutput.ok) {
          sendError(
            request.id,
            checkedOutput.code,
            checkedOutput.code === "payload_too_large"
              ? "Management RPC output exceeds the size limit."
              : "Management RPC output was rejected.",
          )

          return
        }

        sendOk(request.id, checkedOutput.value === undefined ? {} : { output: checkedOutput.value })
      } catch {
        sendError(request.id, "unavailable", "Management RPC call failed.")
      } finally {
        clearTimeout(timeout)
        managementControllers.delete(controller)
      }

      return
    }

    // panel.storage.* methods: host strictly derives (extensionID, contentDigest) from mount.
    if (!hasCapability(mount, "panel.storage")) {
      sendError(request.id, "unauthorized", "Missing panel.storage capability.")

      return
    }

    try {
      if (request.method === "panel.storage.get") {
        const parsed = decodeStorageKey(request.params)

        if (Option.isNone(parsed)) {
          sendError(request.id, "invalid_input", "Invalid storage key.")

          return
        }

        const value = deps.manager.storageGet(mount.extensionID, mount.contentDigest, parsed.value.key)

        if (!getLiveMount()) {
          sendError(request.id, "unavailable", "Panel mount is no longer active.")

          return
        }

        sendOk(request.id, { value: value === undefined ? null : value, found: value !== undefined })

        return
      }

      if (request.method === "panel.storage.set") {
        const parsed = decodeStorageSet(request.params)

        if (Option.isNone(parsed)) {
          sendError(request.id, "invalid_input", "Invalid storage set parameters.")

          return
        }

        deps.manager.storageSet(mount.extensionID, mount.contentDigest, parsed.value.key, parsed.value.value)
        sendOk(request.id, { ok: true })

        return
      }

      if (request.method === "panel.storage.delete") {
        const parsed = decodeStorageKey(request.params)

        if (Option.isNone(parsed)) {
          sendError(request.id, "invalid_input", "Invalid storage key.")

          return
        }

        deps.manager.storageDelete(mount.extensionID, mount.contentDigest, parsed.value.key)
        sendOk(request.id, { ok: true })
      }
    } catch (error) {
      if (error instanceof ExtensionError) {
        if (error.code === "tooLarge") {
          sendError(request.id, "payload_too_large", error.message)

          return
        }

        if (error.code === "input") {
          sendError(request.id, "invalid_input", error.message)

          return
        }

        sendError(request.id, "unavailable", error.message)

        return
      }

      sendError(request.id, "unavailable", "Storage operation failed.")
    }
  }

  const domListener = (event: { readonly data: unknown }) => {
    void handleMessage(event).catch(() => undefined)
  }

  const nodeListener: PortListener = (message) => {
    const wrapped =
      Predicate.isObjectOrArray(message) && "data" in message && !("mountID" in message) && !("method" in message)

    domListener({ data: wrapped ? message.data : message })
  }

  if (port.addEventListener) {
    port.addEventListener("message", domListener)
    port.start?.()
  } else if (port.on) {
    port.on("message", nodeListener)
    port.start?.()
  }

  const dispose = (reason = "closed") => {
    if (closed) return
    safePost({
      mountID,
      epoch,
      event: "revoked",
      payload: { reason },
    })
    closed = true
    proposals.clear()

    for (const controller of managementControllers) controller.abort()
    managementControllers.clear()
    unsubscribeInvalidation()

    if (port.removeEventListener) port.removeEventListener("message", domListener)

    if (port.off) port.off("message", nodeListener)

    try {
      port.close()
    } catch {
      // Ignore already-closed port.
    }
  }

  const unsubscribeInvalidation = deps.registry.onInvalidated(mountID, (reason) => {
    dispose(reason)
  })

  return {
    get ready() {
      return ready && !closed
    },

    get closed() {
      return closed
    },

    pushEvent(event: "theme" | "locale" | "session.context", payload: string | RawSessionContext): boolean {
      const mount = getLiveMount()

      if (!mount) return false

      if (event === "theme") {
        const parsed = decodeThemePayload(payload)

        if (Option.isNone(parsed)) return false

        return safePost({ mountID, epoch, event, payload: parsed.value })
      }

      if (event === "locale") {
        const parsed = decodeLocalePayload(payload)

        if (Option.isNone(parsed)) return false

        return safePost({ mountID, epoch, event, payload: parsed.value })
      }

      if (!hasCapability(mount, "session.context.read")) return false
      const parsed = decodeRawSessionContext(payload)

      if (Option.isNone(parsed)) return false
      const rawContext = parsed.value

      if (!mount.target.sessionID || rawContext.sessionID !== mount.target.sessionID) return false

      if (rawContext.directory !== mount.target.locationDirectory) return false

      const bounded = boundSessionContext(rawContext, WEB_PANEL_BRIDGE_LIMITS.maxContextMessages)

      return safePost({ mountID, epoch, event, payload: bounded })
    },

    /**
     * Explicit user-confirmed execution of a pending proposal.
     * Re-verifies mount liveness, epoch, target identity, and capability before applying.
     */
    async confirmProposal(proposalID: string): Promise<{ readonly applied: boolean; readonly reason?: string }> {
      const proposal = proposals.get(proposalID)

      if (!proposal) return { applied: false, reason: "not_found_or_expired" }
      proposals.delete(proposalID)

      const latest = getLiveMount()

      if (
        !latest ||
        latest.mountID !== proposal.mountID ||
        latest.epoch !== proposal.epoch ||
        latest.contentDigest !== proposal.contentDigest ||
        !sameTarget(latest.target, proposal.target) ||
        !hasCapability(latest, "session.intent.propose")
      ) {
        return { applied: false, reason: "stale_mount_or_target" }
      }

      if (!deps.host.applyPrefillProposal) return { applied: false, reason: "handler_unavailable" }
      await deps.host.applyPrefillProposal(proposal)

      return { applied: true }
    },

    dispose,
  }
}
