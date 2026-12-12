// Phase 2a/2b Backend B: External Chrome/Edge extension backend over Candidate 1 local HTTP/WS bridge.
// Implements the 3-state debugger lifecycle (detached_idle / attached / user_revoked / transport_lost),
// explicit user-tab claiming, post-approval target drift checks, shared zero-Electron pure-CDP operations
// (`cdp-core.ts` + `diagnostics.ts`), and deterministic `browser.unsupported` for IAB-only operations.
// Zero Electron imports.

import { Browser } from "@omnixa/plugin-browser/rpc"
import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping.js"
import { Schema } from "effect"
import {
  createCdpEventHub,
  dispatchClick,
  dispatchKeyChord,
  evaluateInPage,
  fillEditableNode,
  formatAxSnapshot,
  type CdpTransport,
} from "./cdp-core"
import { createDiagnostics } from "./diagnostics"
import { BrowserCodeError } from "./errors"
import {
  BridgeTransportLostError,
  type BridgeChromeTab,
  type BridgeEvent,
  type ExtensionBridge,
} from "./extension-bridge"
import { destinationOrigin } from "./policy"

export type DebuggerState = "detached_idle" | "attached" | "user_revoked" | "transport_lost"

interface TrackedTab {
  readonly id: Browser.TabID
  readonly chromeTabId: number
  windowId: number
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  generation: number
  lastLoaderId?: string
  claimed: boolean
  debuggerState: DebuggerState
  refs: Map<string, number>
  activeSignal?: AbortSignal
  readonly events: ReturnType<typeof createCdpEventHub>
  readonly cdp: CdpTransport
  readonly diagnostics: ReturnType<typeof createDiagnostics>
}

export interface ExtensionBackend {
  readonly handleEvent: (event: BridgeEvent) => void
  readonly handleTransportLost: () => void
  readonly handleTransportReconnected: () => void
  readonly releaseAll: (reason: Browser.ReleaseReason) => Promise<void>
  readonly debuggerState: (tabID: Browser.TabID) => DebuggerState | undefined
  readonly state: () => Browser.State
  readonly execute: (command: Browser.Command, signal: AbortSignal) => Promise<Browser.Result>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseChromeTab(value: unknown): BridgeChromeTab | undefined {
  if (!isRecord(value)) return undefined
  if (
    typeof value.chromeTabId !== "number" ||
    typeof value.windowId !== "number" ||
    typeof value.url !== "string" ||
    typeof value.title !== "string" ||
    typeof value.active !== "boolean"
  ) {
    return undefined
  }
  return {
    chromeTabId: value.chromeTabId,
    windowId: value.windowId,
    url: value.url,
    title: value.title,
    active: value.active,
    ...(typeof value.loading === "boolean" ? { loading: value.loading } : {}),
    ...(typeof value.canGoBack === "boolean" ? { canGoBack: value.canGoBack } : {}),
    ...(typeof value.canGoForward === "boolean" ? { canGoForward: value.canGoForward } : {}),
    ...(typeof value.omnixaOwned === "boolean" ? { omnixaOwned: value.omnixaOwned } : {}),
  }
}

export function createExtensionBackend(input: {
  readonly bridge: ExtensionBridge
  readonly onStateChanged?: (state: Browser.State) => void
}): ExtensionBackend {
  const byTabID = new Map<Browser.TabID, TrackedTab>()
  const byChromeId = new Map<number, TrackedTab>()
  const UNSUPPORTED_OPERATIONS = new Set<Browser.Method>([
    "lighthouse",
    "trace.start",
    "trace.stop",
    "trace.analyze",
    "cpu.start",
    "cpu.stop",
    "cpu.analyze",
    "heap.snapshot",
    "heap.summary",
    "heap.query",
    "heap.object",
    "heap.compare",
    "recording.start",
    "recording.stop",
    "files.list",
    "files.get",
    "files.upload",
    "files.drop",
    "preview",
  ])
  let focusedTabID: Browser.TabID | null = null
  let nextRefNum = 1

  const toTab = (tab: TrackedTab): Browser.Tab => ({
    id: tab.id,
    url: tab.url,
    title: tab.title,
    loading: tab.loading,
    canGoBack: tab.canGoBack,
    canGoForward: tab.canGoForward,
    generation: tab.generation,
    backend: "extension",
    networkHost: "desktop",
    claimed: tab.claimed,
  })

  const snapshotState = (): Browser.State => ({
    tabs: [...byTabID.values()].map(toTab),
    focusedTabID,
    backend: "extension",
    networkHost: "desktop",
  })

  const notifyState = () => {
    input.onStateChanged?.(snapshotState())
  }

  const wrapBridgeCall = async (
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    try {
      return await input.bridge.call(method, params, signal)
    } catch (error) {
      if (error instanceof BridgeTransportLostError) {
        handleTransportLost()
        throw new BrowserCodeError("transport_lost", error.message, { cause: error })
      }
      throw error
    }
  }

  const ensureAttached = async (tab: TrackedTab, signal: AbortSignal) => {
    if (tab.debuggerState === "user_revoked") {
      throw new BrowserCodeError(
        "user_revoked",
        "Chrome debugger control was revoked by the user for this tab (canceled_by_user). Automatic re-attach is forbidden; call browser.tabs.claim({tabID}) after explicit re-authorization or open a new tab.",
      )
    }
    if (tab.debuggerState === "transport_lost") {
      throw new BrowserCodeError(
        "transport_lost",
        "External Chrome extension connection was lost. Wait for reconnection and call browser.tabs.list({}) + browser.snapshot({tabID}) to inspect current state before acting.",
      )
    }
    if (tab.debuggerState === "attached") return
    await wrapBridgeCall("debugger.attach", { chromeTabId: tab.chromeTabId, protocolVersion: "1.3" }, signal)
    tab.debuggerState = "attached"
    await Promise.all([
      tab.diagnostics.enable().catch(() => undefined),
      sendCdp(tab, "Page.enable", {}, signal).catch(() => undefined),
      sendCdp(tab, "DOM.enable", {}, signal).catch(() => undefined),
    ])
  }

  const sendCdp = async (
    tab: TrackedTab,
    method: string,
    params: object,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> => {
    // Hard invariant: NEVER auto re-attach after user_revoked or transport_lost.
    if (tab.debuggerState === "user_revoked") {
      throw new BrowserCodeError(
        "user_revoked",
        `Refused CDP '${method}' because the user detached the debugger (canceled_by_user). Call browser.tabs.claim({tabID}) to re-authorize.`,
      )
    }
    if (tab.debuggerState === "transport_lost") {
      throw new BrowserCodeError(
        "transport_lost",
        `Refused CDP '${method}' while extension transport is lost; reconnect and re-observe first.`,
      )
    }
    await ensureAttached(tab, signal)
    const raw = await wrapBridgeCall("debugger.sendCommand", { chromeTabId: tab.chromeTabId, method, params }, signal)
    return isRecord(raw) ? raw : {}
  }

  const createTabTransport = (
    events: ReturnType<typeof createCdpEventHub>,
    getTab: () => TrackedTab,
  ): CdpTransport => ({
    async send<Method extends keyof ProtocolMapping.Commands>(
      method: Method,
      params: object = {},
      _sessionID?: string,
    ): Promise<ProtocolMapping.Commands[Method]["returnType"]> {
      const tab = getTab()
      const raw = await sendCdp(tab, method, params, tab.activeSignal ?? new AbortController().signal)
      // SAFETY: chrome.debugger 1.3 returns the JSON result matching ProtocolMapping.Commands[Method]["returnType"].
      return raw as ProtocolMapping.Commands[Method]["returnType"]
    },
    on<Method extends keyof ProtocolMapping.Events>(
      method: Method,
      callback: (params: ProtocolMapping.Events[Method][0], sessionID?: string) => void,
    ) {
      return events.on(method, callback)
    },
  })

  const upsertChromeTab = (raw: BridgeChromeTab) => {
    const existing = byChromeId.get(raw.chromeTabId)
    if (existing) {
      const urlChanged = existing.url !== raw.url
      existing.windowId = raw.windowId
      existing.url = raw.url
      existing.title = raw.title
      existing.loading = raw.loading ?? false
      existing.canGoBack = raw.canGoBack ?? existing.canGoBack
      existing.canGoForward = raw.canGoForward ?? existing.canGoForward
      if (urlChanged) {
        existing.generation++
        existing.refs.clear()
        existing.diagnostics.clear()
      }
      if (raw.active) focusedTabID = existing.id
      return existing
    }
    const id = Browser.TabID.make(`tab_${crypto.randomUUID()}`)
    const events = createCdpEventHub()
    let createdRef: TrackedTab | undefined
    const cdp = createTabTransport(events, () => {
      if (!createdRef) throw new Error("Tab transport accessed before initialization")
      return createdRef
    })
    const diagnostics = createDiagnostics(cdp)
    const created: TrackedTab = {
      id,
      chromeTabId: raw.chromeTabId,
      windowId: raw.windowId,
      url: raw.url,
      title: raw.title,
      loading: raw.loading ?? false,
      canGoBack: raw.canGoBack ?? false,
      canGoForward: raw.canGoForward ?? false,
      generation: 1,
      claimed: raw.omnixaOwned === true,
      debuggerState: "detached_idle",
      refs: new Map(),
      events,
      cdp,
      diagnostics,
    }
    createdRef = created
    byTabID.set(id, created)
    byChromeId.set(raw.chromeTabId, created)
    if (raw.active) focusedTabID = id
    return created
  }

  const removeChromeTab = (chromeTabId: number) => {
    const existing = byChromeId.get(chromeTabId)
    if (!existing) return
    existing.events.clear()
    byChromeId.delete(chromeTabId)
    byTabID.delete(existing.id)
    if (focusedTabID === existing.id) {
      focusedTabID = byTabID.keys().next().value ?? null
    }
  }

  const syncTabs = (tabs: readonly BridgeChromeTab[]) => {
    const seen = new Set<number>()
    for (const raw of tabs) {
      seen.add(raw.chromeTabId)
      upsertChromeTab(raw)
    }
    for (const chromeTabId of [...byChromeId.keys()]) {
      if (!seen.has(chromeTabId)) removeChromeTab(chromeTabId)
    }
    notifyState()
  }

  const handleDebuggerEvent = (chromeTabId: number, method: string, params: unknown) => {
    const tab = byChromeId.get(chromeTabId)
    if (!tab || !isRecord(params)) return

    if (method === "Page.frameNavigated") {
      const frame = isRecord(params.frame) ? params.frame : undefined
      if (frame && !frame.parentId && typeof frame.url === "string") {
        const loaderId = typeof frame.loaderId === "string" ? frame.loaderId : undefined
        // Every top-level document commit (including same-URL reloads with a new loaderId)
        // replaces the document identity and must advance generation + invalidate stale refs.
        const isDuplicateLoader = loaderId !== undefined && tab.lastLoaderId === loaderId && tab.url === frame.url
        if (!isDuplicateLoader) {
          tab.url = frame.url
          tab.lastLoaderId = loaderId
          tab.generation++
          tab.refs.clear()
          tab.diagnostics.clear()
          notifyState()
        }
      }
    }

    tab.events.emit(method, params, undefined)
  }

  const handleEvent = (event: BridgeEvent) => {
    if (event.type === "tabs.sync") {
      syncTabs(event.tabs)
      return
    }
    if (event.type === "tab.closed") {
      removeChromeTab(event.chromeTabId)
      notifyState()
      return
    }
    if (event.type === "debugger.detached") {
      const tab = byChromeId.get(event.chromeTabId)
      if (!tab) return
      if (event.reason === "canceled_by_user" || event.reason === "replaced_with_devtools") {
        tab.debuggerState = "user_revoked"
        return
      }
      if (tab.debuggerState === "attached") {
        tab.debuggerState = "detached_idle"
      }
      return
    }
    if (event.type === "debugger.event") {
      handleDebuggerEvent(event.chromeTabId, event.method, event.params)
    }
  }

  const handleTransportLost = () => {
    for (const tab of byTabID.values()) {
      if (tab.debuggerState === "attached" || tab.debuggerState === "detached_idle") {
        tab.debuggerState = "transport_lost"
      }
    }
  }

  const handleTransportReconnected = () => {
    for (const tab of byTabID.values()) {
      if (tab.debuggerState === "transport_lost") {
        tab.debuggerState = "detached_idle"
      }
    }
  }

  const releaseAll = async (_reason: Browser.ReleaseReason) => {
    const attached = [...byTabID.values()].filter((tab) => tab.debuggerState === "attached")
    for (const tab of attached) {
      tab.debuggerState = "detached_idle"
      await input.bridge.call("debugger.detach", { chromeTabId: tab.chromeTabId }).catch(() => undefined)
    }
  }

  const verifyTargetConsistency = (tab: TrackedTab, command: Browser.Command) => {
    if (command.generation !== undefined && tab.generation !== command.generation) {
      throw new BrowserCodeError(
        "target_drifted",
        `Tab generation changed from ${command.generation} to ${tab.generation} before execution. Re-observe with browser.snapshot({tabID}).`,
      )
    }
    if (command.target?.key) {
      const parts = command.target.key.split(":")
      const expectedOrigin = parts.slice(2).join(":")
      const currentOrigin = destinationOrigin(tab.url) ?? "about:blank"
      if (expectedOrigin && expectedOrigin !== currentOrigin) {
        throw new BrowserCodeError(
          "target_drifted",
          `Tab origin drifted from '${expectedOrigin}' to '${currentOrigin}' before execution. Re-observe before acting.`,
        )
      }
    }
  }

  const requireTab = (tabID: Browser.TabID, command: Browser.Command, allowUnclaimed = false) => {
    const tab = byTabID.get(tabID)
    if (!tab) {
      throw new Error(
        "Browser tab is unavailable. Call browser.tabs.list({}) and use an existing tabID from this external Chrome session.",
      )
    }
    if (!allowUnclaimed && !tab.claimed) {
      throw new BrowserCodeError(
        "tab_unclaimed",
        "This user-opened Chrome tab is not claimed. Call browser.tabs.claim({tabID}) for explicit approval before inspecting or mutating it.",
      )
    }
    verifyTargetConsistency(tab, command)
    return tab
  }

  const resolveRefElement = (tab: TrackedTab, ref: Browser.Ref) => {
    const key = ref.replace(/^@/, "")
    const backendID = tab.refs.get(key)
    if (backendID === undefined) {
      throw new Error(`Element ref '${ref}' is stale or unknown. Call browser.snapshot({tabID}) for fresh refs.`)
    }
    return { backendID }
  }

  const execute = async (command: Browser.Command, signal: AbortSignal): Promise<Browser.Result> => {
    const action = command.action
    if (UNSUPPORTED_OPERATIONS.has(action.type)) {
      throw new BrowserCodeError(
        "unsupported",
        `browser.${action.type} is not supported on the external Chrome extension backend (backend=extension, networkHost=desktop). Use the built-in iab backend for this operation.`,
      )
    }

    if (action.type === "tabs.list") {
      const listed = await wrapBridgeCall("tabs.list", {}, signal)
      const rawTabs = isRecord(listed) && Array.isArray(listed.tabs) ? listed.tabs : []
      syncTabs(rawTabs.map(parseChromeTab).filter((item): item is BridgeChromeTab => item !== undefined))
      return { value: snapshotState(), files: [] }
    }

    if (action.type === "tabs.open") {
      const rawCreated = await wrapBridgeCall(
        "tabs.create",
        { url: action.url ?? "about:blank", focus: action.focus !== false, groupName: "Omnixa" },
        signal,
      )
      const created = parseChromeTab(rawCreated)
      if (!created) throw new Error("External browser extension returned invalid tab metadata on tabs.create.")
      const tab = upsertChromeTab({ ...created, omnixaOwned: true })
      tab.claimed = true
      if (action.focus !== false) focusedTabID = tab.id
      notifyState()
      return { value: toTab(tab), files: [] }
    }

    if (action.type === "tabs.claim") {
      const tab = requireTab(action.tabID, command, true)
      tab.claimed = true
      // Explicit user re-claim clears a prior user_revoked state so subsequent operations may attach cleanly.
      if (tab.debuggerState === "user_revoked") tab.debuggerState = "detached_idle"
      notifyState()
      return { value: toTab(tab), files: [] }
    }

    if (action.type === "tabs.focus") {
      const tab = requireTab(action.tabID, command, true)
      await wrapBridgeCall("tabs.focus", { chromeTabId: tab.chromeTabId }, signal)
      focusedTabID = tab.id
      notifyState()
      return { value: toTab(tab), files: [] }
    }

    if (action.type === "tabs.close") {
      const tab = requireTab(action.tabID, command, false)
      if (tab.debuggerState === "attached") {
        await input.bridge.call("debugger.detach", { chromeTabId: tab.chromeTabId }).catch(() => undefined)
      }
      await wrapBridgeCall("tabs.close", { chromeTabId: tab.chromeTabId }, signal)
      removeChromeTab(tab.chromeTabId)
      notifyState()
      return { value: snapshotState(), files: [] }
    }

    if (!("tabID" in action)) {
      throw new BrowserCodeError(
        "unsupported",
        `browser.${action.type} is not supported on the external Chrome extension backend.`,
      )
    }

    const tab = requireTab(action.tabID, command, false)
    const previousSignal = tab.activeSignal
    tab.activeSignal = signal

    try {
      if (action.type === "navigate") {
        await tab.cdp.send("Page.navigate", { url: action.url })
        tab.url = action.url
        tab.generation++
        tab.refs.clear()
        tab.diagnostics.clear()
        notifyState()
        return { value: toTab(tab), files: [] }
      }

      if (action.type === "snapshot" || action.type === "find") {
        const depth = action.type === "snapshot" ? (action.depth ?? 8) : 8
        const ax = await tab.cdp.send("Accessibility.getFullAXTree", { depth })
        const nodes = Array.isArray(ax.nodes) ? ax.nodes : []
        const selected = action.type === "snapshot" && action.ref ? resolveRefElement(tab, action.ref) : undefined
        const root = selected ? nodes.find((node) => node.backendDOMNodeId === selected.backendID) : nodes[0]
        if (!root) {
          return { value: { tab: toTab(tab), content: "", truncated: false }, files: [] }
        }
        tab.refs.clear()
        const formatted = await formatAxSnapshot({
          nodes,
          root,
          depth,
          allocateRef: (node, actionable) => {
            if (!actionable || node.backendDOMNodeId === undefined) return ""
            const ref = `e${nextRefNum++}`
            tab.refs.set(ref, node.backendDOMNodeId)
            return ref
          },
          filterText: action.type === "find" ? action.text : undefined,
        })
        return {
          value: { tab: toTab(tab), ...formatted },
          files: [],
        }
      }

      if (action.type === "click") {
        const element = resolveRefElement(tab, action.ref)
        await tab.cdp.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: element.backendID }).catch(() => undefined)
        const box = await tab.cdp.send("DOM.getBoxModel", { backendNodeId: element.backendID })
        const quad = Array.isArray(box.model?.content) ? box.model.content : undefined
        if (!quad || quad.length < 8) {
          throw new Error(`Could not resolve clickable geometry for ref '${action.ref}'.`)
        }
        const position = {
          x: ((quad[0] ?? 0) + (quad[2] ?? 0) + (quad[4] ?? 0) + (quad[6] ?? 0)) / 4,
          y: ((quad[1] ?? 0) + (quad[3] ?? 0) + (quad[5] ?? 0) + (quad[7] ?? 0)) / 4,
        }
        await dispatchClick(tab.cdp, position, action.button ?? "left", action.count ?? 1, action.modifiers)
        return { value: toTab(tab), files: [] }
      }

      if (action.type === "fill") {
        await fillEditableNode(tab.cdp, resolveRefElement(tab, action.ref), action.text, signal)
        return { value: toTab(tab), files: [] }
      }

      if (action.type === "press") {
        await dispatchKeyChord(tab.cdp, action.key)
        return { value: toTab(tab), files: [] }
      }

      if (action.type === "evaluate") {
        const evaluated = await evaluateInPage(tab.cdp, {
          script: action.script,
          element: action.ref ? resolveRefElement(tab, action.ref) : undefined,
          signal,
        })
        return {
          value: { tab: toTab(tab), value: toJsonValue(evaluated) },
          files: [],
        }
      }

      if (action.type === "console") {
        return { value: { tab: toTab(tab), ...tab.diagnostics.console(action) }, files: [] }
      }

      if (action.type === "network.list") {
        return { value: { tab: toTab(tab), ...tab.diagnostics.list(action) }, files: [] }
      }

      if (action.type === "network.get") {
        return { value: { tab: toTab(tab), ...(await tab.diagnostics.get(action)) }, files: [] }
      }

      if (action.type === "screenshot") {
        const format = action.format ?? "png"
        const capture = await tab.cdp.send("Page.captureScreenshot", {
          format,
          ...(action.quality !== undefined && format !== "png" ? { quality: action.quality } : {}),
          ...(action.fullPage ? { captureBeyondViewport: true } : {}),
        })
        const bytes = Buffer.from(capture.data ?? "", "base64")
        if (bytes.byteLength > Browser.MAX_FILE_BYTES) {
          throw new Error(`Screenshot exceeded maximum transfer limit of ${Browser.MAX_FILE_BYTES} bytes.`)
        }
        const fileID = Browser.FileID.make(`file_${crypto.randomUUID()}`)
        const mime = format === "jpeg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png"
        const name = `screenshot.${format}`
        return {
          value: {
            tab: toTab(tab),
            files: [{ id: fileID, name, mime, bytes: bytes.byteLength, path: "" }],
          },
          files: [{ id: fileID, name, mime, data: new Uint8Array(bytes) }],
        }
      }

      throw new BrowserCodeError(
        "unsupported",
        `browser.${action.type} is not supported on the external Chrome extension backend.`,
      )
    } finally {
      tab.activeSignal = previousSignal
    }
  }

  return {
    handleEvent,
    handleTransportLost,
    handleTransportReconnected,
    releaseAll,
    debuggerState: (tabID) => byTabID.get(tabID)?.debuggerState,
    state: snapshotState,
    execute,
  }
}

function toJsonValue(value: unknown): Schema.Json {
  if (value === undefined) return null
  return Schema.decodeUnknownSync(Schema.Json)(value)
}
