// Phase 2a Backend B: External Chrome/Edge extension backend over Candidate 1 local HTTP/WS bridge.
// Implements the 3-state debugger lifecycle (detached_idle / attached / user_revoked / transport_lost),
// explicit user-tab claiming, post-approval target drift checks, minimal real CDP operations,
// and deterministic `browser.unsupported` for IAB-only operations. Zero Electron imports.

import { Browser } from "@omnixa/plugin-browser/rpc"
import { Schema } from "effect"
import { BrowserCodeError } from "./errors"
import {
  BridgeTransportLostError,
  type BridgeChromeTab,
  type BridgeEvent,
  type ExtensionBridge,
} from "./extension-bridge"
import { destinationOrigin } from "./policy"

export type DebuggerState = "detached_idle" | "attached" | "user_revoked" | "transport_lost"

const MAX_CONSOLE_ENTRIES = 200
const MAX_NETWORK_ENTRIES = 200
const MAX_SNAPSHOT_CHARS = 80_000
const DEFAULT_MAX_BODY_CHARS = 10_000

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
  "files.list",
  "files.get",
  "files.upload",
  "files.drop",
  "preview",
])

interface StoredConsole extends Browser.ConsoleEntry {}

interface StoredNetwork {
  request: Browser.NetworkRequest
  requestHeaders: Array<{ readonly name: string; readonly value: string }>
  responseHeaders: Array<{ readonly name: string; readonly value: string }>
  requestBody?: string
}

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
  claimed: boolean
  debuggerState: DebuggerState
  refs: Map<Browser.Ref, number>
  consoleEntries: StoredConsole[]
  consoleDropped: number
  networkEntries: Map<string, StoredNetwork>
  networkOrder: string[]
  networkDropped: number
}

interface AxNode {
  readonly nodeId: string
  readonly ignored?: boolean
  readonly role?: { readonly value?: string }
  readonly name?: { readonly value?: string }
  readonly value?: { readonly value?: string }
  readonly backendDOMNodeId?: number
  readonly childIds?: readonly string[]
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

function parseAxNode(value: unknown): AxNode | undefined {
  if (!isRecord(value) || typeof value.nodeId !== "string") return undefined
  return {
    nodeId: value.nodeId,
    ignored: value.ignored === true,
    role: isRecord(value.role) && typeof value.role.value === "string" ? { value: value.role.value } : undefined,
    name: isRecord(value.name) && typeof value.name.value === "string" ? { value: value.name.value } : undefined,
    value: isRecord(value.value) && typeof value.value.value === "string" ? { value: value.value.value } : undefined,
    backendDOMNodeId: typeof value.backendDOMNodeId === "number" ? value.backendDOMNodeId : undefined,
    childIds: Array.isArray(value.childIds)
      ? value.childIds.filter((item): item is string => typeof item === "string")
      : undefined,
  }
}

export function createExtensionBackend(input: {
  readonly bridge: ExtensionBridge
  readonly onStateChanged?: (state: Browser.State) => void
}): ExtensionBackend {
  const byTabID = new Map<Browser.TabID, TrackedTab>()
  const byChromeId = new Map<number, TrackedTab>()
  let focusedTabID: Browser.TabID | null = null
  let nextRefNum = 1
  let nextConsoleNum = 1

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
      }
      if (raw.active) focusedTabID = existing.id
      return existing
    }
    const id = Browser.TabID.make(`tab_${crypto.randomUUID()}`)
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
      consoleEntries: [],
      consoleDropped: 0,
      networkEntries: new Map(),
      networkOrder: [],
      networkDropped: 0,
    }
    byTabID.set(id, created)
    byChromeId.set(raw.chromeTabId, created)
    if (raw.active) focusedTabID = id
    return created
  }

  const removeChromeTab = (chromeTabId: number) => {
    const existing = byChromeId.get(chromeTabId)
    if (!existing) return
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

  const recordConsole = (tab: TrackedTab, entry: StoredConsole) => {
    if (tab.consoleEntries.length >= MAX_CONSOLE_ENTRIES) {
      tab.consoleEntries.shift()
      tab.consoleDropped++
    }
    tab.consoleEntries.push(entry)
  }

  const recordNetwork = (tab: TrackedTab, id: string, next: StoredNetwork) => {
    if (!tab.networkEntries.has(id)) {
      if (tab.networkOrder.length >= MAX_NETWORK_ENTRIES) {
        const evicted = tab.networkOrder.shift()
        if (evicted) tab.networkEntries.delete(evicted)
        tab.networkDropped++
      }
      tab.networkOrder.push(id)
    }
    tab.networkEntries.set(id, next)
  }

  const handleDebuggerEvent = (chromeTabId: number, method: string, params: unknown) => {
    const tab = byChromeId.get(chromeTabId)
    if (!tab || !isRecord(params)) return

    if (method === "Page.frameNavigated") {
      const frame = isRecord(params.frame) ? params.frame : undefined
      if (frame && !frame.parentId && typeof frame.url === "string") {
        if (tab.url !== frame.url) {
          tab.url = frame.url
          tab.generation++
          tab.refs.clear()
          tab.consoleEntries = []
          tab.consoleDropped = 0
          tab.networkEntries.clear()
          tab.networkOrder = []
          tab.networkDropped = 0
          notifyState()
        }
      }
      return
    }

    if (method === "Runtime.consoleAPICalled") {
      const rawType = typeof params.type === "string" ? params.type : "info"
      const level =
        rawType === "error" || rawType === "assert"
          ? "error"
          : rawType === "warning"
            ? "warning"
            : rawType === "debug"
              ? "debug"
              : "info"
      const args = Array.isArray(params.args) ? params.args : []
      const text = args
        .map((arg) => {
          if (!isRecord(arg)) return String(arg)
          if (typeof arg.value === "string") return arg.value
          if (arg.value !== undefined) return JSON.stringify(arg.value)
          if (typeof arg.description === "string") return arg.description
          return String(arg.type ?? "")
        })
        .join(" ")
      recordConsole(tab, {
        id: `console_${nextConsoleNum++}`,
        timestampMs: typeof params.timestamp === "number" ? params.timestamp : Date.now(),
        level,
        text: text.slice(0, 4_000),
        textTruncated: text.length > 4_000,
      })
      return
    }

    if (method === "Log.entryAdded") {
      const entry = isRecord(params.entry) ? params.entry : undefined
      if (!entry) return
      const rawLevel = typeof entry.level === "string" ? entry.level : "info"
      const level =
        rawLevel === "error"
          ? "error"
          : rawLevel === "warning"
            ? "warning"
            : rawLevel === "verbose"
              ? "debug"
              : "info"
      const text = typeof entry.text === "string" ? entry.text : ""
      recordConsole(tab, {
        id: `console_${nextConsoleNum++}`,
        timestampMs: typeof entry.timestamp === "number" ? entry.timestamp : Date.now(),
        level,
        text: text.slice(0, 4_000),
        textTruncated: text.length > 4_000,
      })
      return
    }

    if (method === "Network.requestWillBeSent") {
      const requestId = typeof params.requestId === "string" ? params.requestId : undefined
      const req = isRecord(params.request) ? params.request : undefined
      if (!requestId || !req || typeof req.url !== "string") return
      const headersObj = isRecord(req.headers) ? req.headers : {}
      const requestHeaders = Object.entries(headersObj).map(([name, value]) => ({
        name: name.slice(0, 2_048),
        value: String(value).slice(0, 10_000),
      }))
      recordNetwork(tab, requestId, {
        request: {
          id: requestId,
          url: req.url,
          method: typeof req.method === "string" ? req.method : "GET",
          resourceType: normalizeResourceType(params.type),
          timestampMs: Date.now(),
          state: "pending",
        },
        requestHeaders,
        responseHeaders: [],
        requestBody: typeof req.postData === "string" ? req.postData : undefined,
      })
      return
    }

    if (method === "Network.responseReceived") {
      const requestId = typeof params.requestId === "string" ? params.requestId : undefined
      const response = isRecord(params.response) ? params.response : undefined
      if (!requestId || !response) return
      const existing = tab.networkEntries.get(requestId)
      if (!existing) return
      const headersObj = isRecord(response.headers) ? response.headers : {}
      existing.responseHeaders = Object.entries(headersObj).map(([name, value]) => ({
        name: name.slice(0, 2_048),
        value: String(value).slice(0, 10_000),
      }))
      existing.request = {
        ...existing.request,
        statusCode: typeof response.status === "number" ? response.status : existing.request.statusCode,
      }
      return
    }

    if (method === "Network.loadingFinished") {
      const requestId = typeof params.requestId === "string" ? params.requestId : undefined
      if (!requestId) return
      const existing = tab.networkEntries.get(requestId)
      if (!existing) return
      existing.request = {
        id: existing.request.id,
        url: existing.request.url,
        method: existing.request.method,
        resourceType: existing.request.resourceType,
        timestampMs: existing.request.timestampMs,
        statusCode: existing.request.statusCode,
        state: "completed",
        durationMs: Math.max(0, Date.now() - existing.request.timestampMs),
      }
      return
    }

    if (method === "Network.loadingFailed") {
      const requestId = typeof params.requestId === "string" ? params.requestId : undefined
      if (!requestId) return
      const existing = tab.networkEntries.get(requestId)
      if (!existing) return
      existing.request = {
        id: existing.request.id,
        url: existing.request.url,
        method: existing.request.method,
        resourceType: existing.request.resourceType,
        timestampMs: existing.request.timestampMs,
        statusCode: existing.request.statusCode,
        state: "failed",
        durationMs: Math.max(0, Date.now() - existing.request.timestampMs),
        failure: typeof params.errorText === "string" ? params.errorText.slice(0, 2_048) : "network_failed",
      }
    }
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
      sendCdp(tab, "Page.enable", {}, signal).catch(() => undefined),
      sendCdp(tab, "Runtime.enable", {}, signal).catch(() => undefined),
      sendCdp(tab, "Log.enable", {}, signal).catch(() => undefined),
      sendCdp(tab, "Network.enable", {}, signal).catch(() => undefined),
      sendCdp(tab, "DOM.enable", {}, signal).catch(() => undefined),
    ])
  }

  const sendCdp = async (
    tab: TrackedTab,
    method: string,
    params: Record<string, unknown>,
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
    const raw = await wrapBridgeCall(
      "debugger.sendCommand",
      { chromeTabId: tab.chromeTabId, method, params },
      signal,
    )
    return isRecord(raw) ? raw : {}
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

  const resolveRefNode = (tab: TrackedTab, ref: Browser.Ref) => {
    const normalized = Browser.Ref.make(ref.startsWith("@") ? ref : `@${ref}`)
    const nodeId = tab.refs.get(normalized) ?? tab.refs.get(ref)
    if (nodeId === undefined) {
      throw new Error(`Element ref '${ref}' is stale or unknown. Call browser.snapshot({tabID}) for fresh refs.`)
    }
    return nodeId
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

    if (action.type === "navigate") {
      await sendCdp(tab, "Page.navigate", { url: action.url }, signal)
      tab.url = action.url
      tab.generation++
      tab.refs.clear()
      tab.consoleEntries = []
      tab.consoleDropped = 0
      tab.networkEntries.clear()
      tab.networkOrder = []
      tab.networkDropped = 0
      notifyState()
      return { value: toTab(tab), files: [] }
    }

    if (action.type === "snapshot") {
      const response = await sendCdp(
        tab,
        "Accessibility.getFullAXTree",
        action.depth !== undefined ? { depth: action.depth } : {},
        signal,
      )
      const nodes = Array.isArray(response.nodes)
        ? response.nodes.map(parseAxNode).filter((item): item is AxNode => item !== undefined)
        : []
      tab.refs.clear()
      const lines = formatAxTree(nodes, (backendDOMNodeId) => {
        const ref = Browser.Ref.make(`@e${nextRefNum++}`)
        tab.refs.set(ref, backendDOMNodeId)
        return ref
      })
      const joined = lines.join("\n")
      const truncated = joined.length > MAX_SNAPSHOT_CHARS
      return {
        value: {
          tab: toTab(tab),
          content: truncated ? joined.slice(0, MAX_SNAPSHOT_CHARS) : joined,
          truncated,
        },
        files: [],
      }
    }

    if (action.type === "click") {
      const backendNodeId = resolveRefNode(tab, action.ref)
      await sendCdp(tab, "DOM.scrollIntoViewIfNeeded", { backendNodeId }, signal).catch(() => undefined)
      const box = await sendCdp(tab, "DOM.getBoxModel", { backendNodeId }, signal)
      const model = isRecord(box.model) ? box.model : undefined
      const quad =
        model && Array.isArray(model.content)
          ? model.content.filter((value): value is number => typeof value === "number")
          : undefined
      if (!quad || quad.length < 8) {
        throw new Error(`Could not resolve clickable geometry for ref '${action.ref}'.`)
      }
      const x = ((quad[0] ?? 0) + (quad[2] ?? 0) + (quad[4] ?? 0) + (quad[6] ?? 0)) / 4
      const y = ((quad[1] ?? 0) + (quad[3] ?? 0) + (quad[5] ?? 0) + (quad[7] ?? 0)) / 4
      const button = action.button ?? "left"
      const clickCount = action.count ?? 1
      await sendCdp(tab, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount }, signal)
      await sendCdp(tab, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount }, signal)
      return { value: toTab(tab), files: [] }
    }

    if (action.type === "fill") {
      const backendNodeId = resolveRefNode(tab, action.ref)
      await sendCdp(tab, "DOM.focus", { backendNodeId }, signal)
      const resolved = await sendCdp(tab, "DOM.resolveNode", { backendNodeId }, signal)
      const objectId = isRecord(resolved.object) && typeof resolved.object.objectId === "string"
        ? resolved.object.objectId
        : undefined
      if (!objectId) throw new Error(`Could not resolve editable element for ref '${action.ref}'.`)
      await sendCdp(
        tab,
        "Runtime.callFunctionOn",
        {
          objectId,
          arguments: [{ value: action.text }],
          functionDeclaration: `function(val) {
            if ("value" in this) {
              this.value = val;
            } else if (this.isContentEditable) {
              this.textContent = val;
            }
            this.dispatchEvent(new Event("input", { bubbles: true }));
            this.dispatchEvent(new Event("change", { bubbles: true }));
          }`,
        },
        signal,
      )
      return { value: toTab(tab), files: [] }
    }

    if (action.type === "evaluate") {
      if (action.ref) {
        const backendNodeId = resolveRefNode(tab, action.ref)
        const resolved = await sendCdp(tab, "DOM.resolveNode", { backendNodeId }, signal)
        const objectId = isRecord(resolved.object) && typeof resolved.object.objectId === "string"
          ? resolved.object.objectId
          : undefined
        if (!objectId) throw new Error(`Could not resolve element for ref '${action.ref}'.`)
        const evaluated = await sendCdp(
          tab,
          "Runtime.callFunctionOn",
          {
            objectId,
            functionDeclaration: `function() { return (${action.script})(this); }`,
            returnByValue: true,
            awaitPromise: true,
          },
          signal,
        )
        const rawValue = isRecord(evaluated.result) ? evaluated.result.value : null
        return {
          value: { tab: toTab(tab), value: toJsonValue(rawValue) },
          files: [],
        }
      }
      const evaluated = await sendCdp(
        tab,
        "Runtime.evaluate",
        { expression: action.script, returnByValue: true, awaitPromise: true },
        signal,
      )
      const rawValue = isRecord(evaluated.result) ? evaluated.result.value : null
      return {
        value: { tab: toTab(tab), value: toJsonValue(rawValue) },
        files: [],
      }
    }

    if (action.type === "console") {
      const severityOrder = { debug: 0, info: 1, warning: 2, error: 3 } as const
      const minSeverity = action.level ? severityOrder[action.level] : 0
      const filtered = tab.consoleEntries.filter((entry) => severityOrder[entry.level] >= minSeverity)
      const cap = action.limit ?? 100
      const truncated = filtered.length > cap
      return {
        value: {
          tab: toTab(tab),
          messages: truncated ? filtered.slice(-cap) : filtered,
          truncated,
          dropped: tab.consoleDropped,
        },
        files: [],
      }
    }

    if (action.type === "network.list") {
      const all = tab.networkOrder
        .map((id) => tab.networkEntries.get(id)?.request)
        .filter((item): item is Browser.NetworkRequest => item !== undefined)
        .filter((item) => (action.urlContains ? item.url.includes(action.urlContains) : true))
        .filter((item) => (action.resourceType ? item.resourceType === action.resourceType : true))
      const cap = action.limit ?? 100
      const truncated = all.length > cap
      return {
        value: {
          tab: toTab(tab),
          requests: truncated ? all.slice(-cap) : all,
          truncated,
          dropped: tab.networkDropped,
        },
        files: [],
      }
    }

    if (action.type === "network.get") {
      const entry = tab.networkEntries.get(action.id)
      if (!entry) {
        throw new Error(`Network request '${action.id}' was not found for this tab.`)
      }
      const maxChars = action.maxBodyChars ?? DEFAULT_MAX_BODY_CHARS
      const requestBody: Browser.Body = !action.includeBody
        ? { state: "notRequested" }
        : entry.requestBody === undefined
          ? { state: "empty" }
          : {
              state: "text",
              text: entry.requestBody.slice(0, maxChars),
              truncated: entry.requestBody.length > maxChars,
            }
      let responseBody: Browser.Body = { state: "notRequested" }
      if (action.includeBody) {
        try {
          const bodyResp = await sendCdp(tab, "Network.getResponseBody", { requestId: action.id }, signal)
          const base64Encoded = bodyResp.base64Encoded === true
          const bodyText = typeof bodyResp.body === "string" ? bodyResp.body : ""
          if (base64Encoded) {
            responseBody = { state: "unavailable", reason: "binary" }
          } else if (!bodyText) {
            responseBody = { state: "empty" }
          } else {
            responseBody = {
              state: "text",
              text: bodyText.slice(0, maxChars),
              truncated: bodyText.length > maxChars,
            }
          }
        } catch {
          responseBody = { state: "unavailable", reason: "notCaptured" }
        }
      }
      return {
        value: {
          tab: toTab(tab),
          request: entry.request,
          requestHeaders: entry.requestHeaders,
          responseHeaders: entry.responseHeaders,
          headersTruncated: false,
          requestBody,
          responseBody,
        },
        files: [],
      }
    }

    if (action.type === "screenshot") {
      const format = action.format ?? "png"
      const capture = await sendCdp(
        tab,
        "Page.captureScreenshot",
        {
          format,
          ...(action.quality !== undefined && format !== "png" ? { quality: action.quality } : {}),
          ...(action.fullPage ? { captureBeyondViewport: true } : {}),
        },
        signal,
      )
      const data = typeof capture.data === "string" ? capture.data : ""
      const bytes = Buffer.from(data, "base64")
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
      `browser.${action.type} is not yet implemented on the Phase 2a external Chrome extension backend.`,
    )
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

function normalizeResourceType(value: unknown): Browser.ResourceType {
  if (typeof value !== "string") return "other"
  const lower = value.toLowerCase()
  const known: readonly Browser.ResourceType[] = [
    "document",
    "stylesheet",
    "image",
    "media",
    "font",
    "script",
    "xhr",
    "fetch",
    "eventsource",
    "websocket",
    "manifest",
    "other",
  ]
  return known.find((item) => item === lower) ?? "other"
}

function toJsonValue(value: unknown): Schema.Json {
  if (value === undefined) return null
  return Schema.decodeUnknownSync(Schema.Json)(value)
}

function formatAxTree(nodes: readonly AxNode[], allocateRef: (backendDOMNodeId: number) => Browser.Ref) {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]))
  const referenced = new Set<string>()
  for (const node of nodes) {
    for (const childId of node.childIds ?? []) referenced.add(childId)
  }
  const roots = nodes.filter((node) => !referenced.has(node.nodeId))
  const lines: string[] = []

  const visit = (node: AxNode, depth: number) => {
    const role = node.role?.value
    const name = node.name?.value
    const val = node.value?.value
    const keep = !node.ignored && role && role !== "none" && role !== "generic"
    if (keep) {
      const ref = node.backendDOMNodeId !== undefined ? ` [${allocateRef(node.backendDOMNodeId)}]` : ""
      const label = name ? ` ${JSON.stringify(name)}` : ""
      const valText = val !== undefined && val !== "" ? ` value=${JSON.stringify(val)}` : ""
      lines.push(`${"  ".repeat(depth)}- ${role}${label}${valText}${ref}`)
    }
    const nextDepth = keep ? depth + 1 : depth
    for (const childId of node.childIds ?? []) {
      const child = byId.get(childId)
      if (child) visit(child, nextDepth)
    }
  }

  for (const root of roots) visit(root, 0)
  return lines
}
