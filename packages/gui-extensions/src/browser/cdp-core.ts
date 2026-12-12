// Zero-Electron shared pure-CDP layer used by both the built-in IAB backend (`chromium.ts`)
// and the external Chrome extension backend (`extension-backend.ts`).
// Must NEVER import `electron` or depend on WebContents/BrowserWindow/partition APIs.

import { EventEmitter } from "node:events"
import { Browser } from "@omnixa/plugin-browser/rpc"
import type { Protocol } from "devtools-protocol"
import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping.js"

/** Minimal CDP transport satisfied by both Electron's `WebContents.debugger` and Chrome's `chrome.debugger` 1.3. */
export interface CdpTransport {
  send<Method extends keyof ProtocolMapping.Commands>(
    method: Method,
    params?: object,
    sessionID?: string,
  ): Promise<ProtocolMapping.Commands[Method]["returnType"]>
  on<Method extends keyof ProtocolMapping.Events>(
    method: Method,
    callback: (params: ProtocolMapping.Events[Method][0], sessionID?: string) => void,
  ): () => void
}

export function createCdpEventHub() {
  const emitter = new EventEmitter()
  emitter.setMaxListeners(0)
  return {
    on<Method extends keyof ProtocolMapping.Events>(
      method: Method,
      callback: (params: ProtocolMapping.Events[Method][0], sessionID?: string) => void,
    ) {
      emitter.on(method, callback)
      return () => {
        emitter.off(method, callback)
      }
    },
    emit(method: string, params: unknown, sessionID?: string) {
      emitter.emit(method, params, sessionID)
    },
    clear() {
      emitter.removeAllListeners()
    },
  }
}

export type CdpElement = {
  readonly backendID: number
  readonly sessionID?: string
}

/** Virtual key codes of the named keys `press` accepts. */
interface KeyCodes {
  readonly [key: string]: number
}

const KEY_CODES: KeyCodes = {
  Enter: 13,
  Tab: 9,
  Escape: 27,
  Backspace: 8,
  Delete: 46,
  ArrowUp: 38,
  ArrowDown: 40,
  ArrowLeft: 37,
  ArrowRight: 39,
  PageUp: 33,
  PageDown: 34,
  Home: 36,
  End: 35,
  Space: 32,
}

const MODIFIER_BITS: Record<string, number> = {
  Alt: 1,
  Control: 2,
  Meta: 4,
  Shift: 8,
}

export function abortError(signal: AbortSignal) {
  if (signal.aborted)
    throw new Error(
      "Browser operation was cancelled. Inspect the tab before deciding to repeat an action; cancellation does not undo changes already made.",
    )
}

export async function waitFor(check: () => boolean | Promise<boolean>, signal: AbortSignal, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  const timeout = () => new Error(`Condition was not met within ${timeoutMs} ms.`)

  // A busy renderer can hold one check past the deadline, so each check races the remaining time.
  while (true) {
    abortError(signal)
    const remaining = deadline - Date.now()

    if (remaining <= 0) throw timeout()
    let timer: ReturnType<typeof setTimeout> | undefined

    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(timeout()), remaining)
    })

    if (await Promise.race([check(), expired]).finally(() => clearTimeout(timer))) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

export async function resolveNode(cdp: CdpTransport, element: CdpElement) {
  const object = await cdp.send("DOM.resolveNode", { backendNodeId: element.backendID }, element.sessionID)

  if (!object.object.objectId)
    throw new Error(
      "Element is no longer available. Call browser.snapshot({tabID}) and use a fresh ref; the page may have replaced the element.",
    )

  return object.object.objectId
}

export async function callOnNode(
  cdp: CdpTransport,
  element: CdpElement,
  functionDeclaration: string,
  args: readonly unknown[] = [],
) {
  const objectId = await resolveNode(cdp, element)

  try {
    const result = await cdp.send(
      "Runtime.callFunctionOn",
      {
        objectId,
        functionDeclaration,
        arguments: args.map((value) => ({ value })),
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      },
      element.sessionID,
    )

    if (result.exceptionDetails)
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)

    // SAFETY: widens CDP's `any` value to unknown; every caller decodes or compares it.
    return result.result.value as unknown
  } finally {
    await cdp.send("Runtime.releaseObject", { objectId }, element.sessionID).catch(() => undefined)
  }
}

export async function evaluateInPage(
  cdp: CdpTransport,
  input: {
    readonly script: string
    readonly element?: CdpElement
    readonly context?: { readonly id: number; readonly sessionID?: string }
    readonly signal: AbortSignal
  },
) {
  const objectId = input.element ? await resolveNode(cdp, input.element) : undefined

  // With a ref, the script is a function that receives the element as its argument and as `this`.
  const value = await (input.element && objectId
    ? cdp
        .send(
          "Runtime.callFunctionOn",
          {
            objectId,
            functionDeclaration: input.script,
            arguments: [{ objectId }],
            awaitPromise: true,
            returnByValue: true,
            userGesture: true,
          },
          input.element.sessionID,
        )
        .finally(() => cdp.send("Runtime.releaseObject", { objectId }, input.element?.sessionID).catch(() => undefined))
    : cdp.send(
        "Runtime.evaluate",
        {
          expression: input.script,
          contextId: input.context?.id,
          awaitPromise: true,
          returnByValue: true,
          userGesture: true,
        },
        input.context?.sessionID,
      ))

  if (value.exceptionDetails)
    throw new Error(
      `Page JavaScript threw an exception. Check the script and ${input.element ? "ref" : "frameID"}; inspect the page before repeating code with side effects. Details: ${(value.exceptionDetails.exception?.description ?? value.exceptionDetails.text).slice(0, 800)}`,
    )
  abortError(input.signal)

  // SAFETY: widens CDP's `any` value to unknown; caller decodes as Schema.Json.
  return (value.result.value ?? null) as unknown
}

export async function dispatchClick(
  cdp: CdpTransport,
  position: { readonly x: number; readonly y: number },
  button: "left" | "right" | "middle" = "left",
  count = 1,
  modifiers: readonly string[] = [],
) {
  const flags = modifiers.reduce((mask, key) => mask | (MODIFIER_BITS[key] ?? 0), 0)
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...position, modifiers: flags })

  for (let clickCount = 1; clickCount <= count; clickCount++) {
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      ...position,
      button,
      clickCount,
      modifiers: flags,
    })
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      ...position,
      button,
      clickCount,
      modifiers: flags,
    })
  }
}

export async function dispatchKeyChord(cdp: CdpTransport, chord: string) {
  if (!chord)
    throw new Error(
      "A key is required. Use a named key such as Enter or ArrowDown, a single character, or a chord such as Control+A.",
    )
  const parts = (chord.endsWith("+") ? chord.slice(0, -1) : chord).split("+")
  const key = parts.pop() || "+"

  const modifiers = parts.reduce((mask, part) => {
    const bit = MODIFIER_BITS[part]

    if (!bit)
      throw new Error(
        `Unknown key modifier ${JSON.stringify(part)}. Supported modifiers are Alt, Control, Meta, and Shift; for example Control+A. Use Meta for macOS command shortcuts.`,
      )

    return mask | bit
  }, 0)

  const code =
    KEY_CODES[key] ??
    (key.length === 1
      ? key.toUpperCase().charCodeAt(0)
      : /^F([1-9]|1[0-2])$/.test(key)
        ? 111 + Number(key.slice(1))
        : undefined)

  if (code === undefined)
    throw new Error(
      `Unknown key ${JSON.stringify(key)}. Use Enter, Tab, Escape, Backspace, Delete, ArrowUp/Down/Left/Right, PageUp/Down, Home, End, Space, F1–F12, or one character. Use browser.fill for text.`,
    )
  // Named keys need their character data too: Enter submits forms and inserts newlines only with "\r".
  const text = key === "Enter" ? "\r" : key === "Space" ? " " : key.length === 1 ? key : undefined

  const event = { key: key === "Space" ? " " : key, windowsVirtualKeyCode: code, modifiers }
  const params = text !== undefined && !(modifiers & 6) ? { ...event, text } : event

  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...params })
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...params })
}

export async function fillEditableNode(
  cdp: CdpTransport,
  element: CdpElement,
  value: string,
  signal: AbortSignal,
) {
  const kind = await callOnNode(
    cdp,
    element,
    "function() { if (this.disabled || this.readOnly) return; if (this instanceof HTMLTextAreaElement || this.isContentEditable) return 'text'; if (!(this instanceof HTMLInputElement)) return; if (['date','time','datetime-local','month','week'].includes(this.type)) return 'structured'; if (!['file','checkbox','radio','button','submit','reset','image','hidden','range','color'].includes(this.type)) return 'text'; }",
  )

  if (!kind)
    throw new Error(
      "Target is not an enabled editable text field. Take a fresh snapshot and choose a textbox; use browser.select for dropdowns, browser.check for checkboxes/radios, or browser.files.upload for file inputs.",
    )

  // Keyboard input cannot compose a date or time control's value; Chromium clears a malformed one.
  if (kind === "structured") {
    await callOnNode(
      cdp,
      element,
      "function(value) { const previous = this.value; this.focus(); this.value = value; if (this.value !== value) { this.value = previous; throw new Error('The ' + this.type + ' input rejected this value and keeps its previous one. Use its required format, for example 2026-09-07 for date, 14:45 for time, 2026-09-07T14:45 for datetime-local, 2026-09 for month, or 2026-W37 for week.'); } this.dispatchEvent(new Event('input',{bubbles:true})); this.dispatchEvent(new Event('change',{bubbles:true})); }",
      [value],
    )

    return
  }

  await cdp.send("DOM.focus", { backendNodeId: element.backendID }, element.sessionID)
  // Focusing this field blurs the previous one; a validation dialog from that blur must stop here.
  abortError(signal)
  await dispatchKeyChord(cdp, process.platform === "darwin" ? "Meta+A" : "Control+A")
  await dispatchKeyChord(cdp, "Backspace")
  abortError(signal)
  await cdp.send("Input.insertText", { text: value })
}

export async function formatAxSnapshot(input: {
  readonly nodes: readonly Protocol.Accessibility.AXNode[]
  readonly root: Protocol.Accessibility.AXNode
  readonly depth: number
  readonly maxLines?: number
  readonly allocateRef: (node: Protocol.Accessibility.AXNode, actionable: boolean) => string
  readonly resolveBox?: (node: Protocol.Accessibility.AXNode, ref: string) => Promise<unknown>
  readonly filterText?: string
}): Promise<{ readonly content: string; readonly truncated: boolean }> {
  const maxLines = input.maxLines ?? 500
  const nodes = new Map(input.nodes.map((node) => [node.nodeId, node]))
  const lines: string[] = []
  let truncated = false

  const walk = async (node: Protocol.Accessibility.AXNode, level: number): Promise<void> => {
    if (level > input.depth || lines.length >= maxLines) {
      truncated = true

      return
    }

    const role = String(node.role?.value ?? "node")
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 40)

    const properties = new Map(node.properties?.map((property) => [property.name, property.value.value]) ?? [])

    if (!node.ignored) {
      const actionable =
        role !== "RootWebArea" &&
        (Boolean(properties.get("focusable")) || /^(button|link|textbox|combobox|checkbox|radio|option)$/.test(role))

      const ref = input.allocateRef(node, actionable)

      const flags = (["checked", "disabled", "expanded", "selected"] as const).flatMap((name) =>
        properties.has(name) ? [`${name}=${properties.get(name)}`] : [],
      )

      const box = ref && input.resolveBox ? await input.resolveBox(node, ref).catch(() => undefined) : undefined

      lines.push(
        `${"  ".repeat(level)}${ref ? `@${ref} ` : ""}[${role}] ${JSON.stringify(
          String(node.name?.value ?? "")
            .replace(/\s+/g, " ")
            .slice(0, 300),
        )} ${flags.join(" ")}${box ? ` box=${JSON.stringify(box)}` : ""}`,
      )
    }

    if (["textbox", "searchbox"].includes(role) || properties.get("editable")) return

    for (const childID of node.childIds ?? []) {
      const child = nodes.get(childID)

      if (child) await walk(child, level + 1)
    }
  }

  await walk(input.root, 0)

  const filter = input.filterText?.toLowerCase()
  const content = (filter !== undefined ? lines.filter((line) => line.toLowerCase().includes(filter)) : lines).join(
    "\n",
  )

  return { content: content.slice(0, Browser.MAX_TEXT), truncated: truncated || content.length > Browser.MAX_TEXT }
}
