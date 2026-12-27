export * as WebPanel from "./web-panel"

import { isBoolean, isNumber, isObject, isObjectOrArray, isString } from "effect/Predicate"

/** JSON values that can cross an isolated panel's MessagePort. */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json }

/** Stable host refusals and local connection outcomes. */
export type ErrorCode =
  | "unauthorized"
  | "invalid_input"
  | "invalid_output"
  | "payload_too_large"
  | "rate_limited"
  | "unavailable"
  | "closed"
  | "timeout"
  | "aborted"

/** A host refusal or a closed panel connection. A failed call is never retried. */
export class WebPanelError extends Error {
  /**
   * Creates a typed bridge failure.
   *
   * @param code - Stable reason to use for UI decisions.
   * @param message - Human-readable explanation without host credentials.
   */
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message)
    this.name = "WebPanelError"
  }
}

/** The host's initial theme, language, and grants for this exact mount. */
export interface Ready {
  /** Theme identifier supplied by the host. */
  readonly theme: string
  /** Locale identifier supplied by the host. */
  readonly locale: string
  /** Explicit grants for this mount, after the native authorization step. */
  readonly capabilities: readonly string[]
}

/** The bounded context of the session already selected by the host. */
export interface SessionContext {
  /** Identity of the bound session. */
  readonly sessionID: string
  /** Display title of the bound session. */
  readonly title: string
  /** Host-selected location; callers cannot substitute another target. */
  readonly directory: string
  /** User and assistant messages permitted by the host's context policy. */
  readonly messages: readonly {
    /** Message identity. */
    readonly id: string
    /** Message author. */
    readonly role: "user" | "assistant"
    /** Bounded plain text. */
    readonly text: string
  }[]
}

/** An update on the current connection. Revocation is observed through `Client.signal`. */
export type Update =
  | {
      /** A change to the window theme. */
      readonly type: "theme"
      /** New host theme identifier. */
      readonly theme: string
    }
  | {
      /** A change to the window language. */
      readonly type: "locale"
      /** New locale identifier. */
      readonly locale: string
    }
  | {
      /** A fresh snapshot of the bound session. */
      readonly type: "session.context"
      /** Bounded context for this mount only. */
      readonly context: SessionContext
    }

/** One panel mount and epoch. It never reconnects or adopts another transferred port. */
export interface Client {
  /** Initial host information. Later changes arrive through `onUpdate`. */
  readonly ready: Ready
  /** Aborted when the host revokes the mount, the page unloads, or `close` is called. */
  readonly signal: AbortSignal
  /** The only management RPC registered for the host-selected backend and target. */
  readonly management: {
    /**
     * Calls one declared management method without choosing a server, package, or Location.
     *
     * @param method - Method declared by both the panel manifest and the active backend.
     * @param input - JSON input decoded by the backend method schema.
     * @param options - Optional local cancellation; already-dispatched work may finish.
     * @returns JSON output, or undefined for a method without output. Decode the domain DTO before displaying it.
     */
    call(
      method: string,
      input?: Json,
      options?: {
        /** Cancels local waiting. A write already sent may still complete. */
        readonly signal?: AbortSignal
      },
    ): Promise<Json | undefined>
  }
  /** Storage isolated by the host to the current extension and content digest. */
  readonly storage: {
    /**
     * Reads one panel-owned value.
     *
     * @param key - Key inside this panel version's namespace.
     * @returns The stored JSON value or undefined when missing.
     */
    get(key: string): Promise<Json | undefined>
    /**
     * Stores one JSON value within the host's per-panel quota.
     *
     * @param key - Key inside this panel version's namespace.
     * @param value - JSON value to store.
     */
    set(key: string, value: Json): Promise<void>
    /**
     * Removes one panel-owned value.
     *
     * @param key - Key inside this panel version's namespace.
     */
    delete(key: string): Promise<void>
  }
  /** Read and propose actions only for the host-selected session. */
  readonly session: {
    /**
     * Reads bounded user and assistant context when session.context.read is granted.
     *
     * @param maxMessages - Optional host-bounded message count, from 1 to 20.
     * @returns The context of this mount's bound session.
     */
    read(maxMessages?: number): Promise<SessionContext>
    /**
     * Proposes a composer prefill for an independent host confirmation. This never submits a prompt.
     *
     * @param text - Proposed plain text.
     * @returns Host proposal identity; the host separately asks the user to accept it.
     */
    propose(text: string): Promise<{
      /** Host identity for this proposal, for correlation only. */
      readonly proposalID: string
      /** The user must accept the proposal before it changes the composer. */
      readonly status: "pending_user_confirmation"
    }>
  }
  /**
   * Requests a host-bounded panel height.
   *
   * @param height - Height in CSS pixels.
   */
  resize(height: number): Promise<void>
  /**
   * Subscribes to validated updates while this mount is live.
   *
   * @param listener - Receives theme, language, or session-context updates.
   * @returns Removes this listener.
   */
  onUpdate(listener: (update: Update) => void): () => void
  /** Closes the port and rejects pending calls. Opening another mount requires a fresh document. */
  close(): void
}

/**
 * Accepts the host's single MessagePort and completes host.ready inside an isolated iframe.
 * No fetch, host SDK runtime, credential, target selection, reconnect, or automatic replay is involved.
 * Messages from another mount or epoch are ignored. Invalid JSON on the current mount closes the port.
 *
 * @param options - Optional cancellation for the lifetime of this document's connection.
 * @returns The connection after the host handshake succeeds.
 */
export async function connect(
  options: {
    /** Cancels connection setup or closes the established client. Omit to follow the document lifetime. */
    readonly signal?: AbortSignal
  } = {},
): Promise<Client> {
  if (typeof window === "undefined" || window.parent === window) {
    throw new WebPanelError("unavailable", "Open this panel from its extension details in Omnixa.")
  }

  if (options.signal?.aborted) throw new WebPanelError("aborted", "Panel connection was cancelled.")

  const init = await new Promise<{ readonly mountID: string; readonly epoch: number; readonly port: MessagePort }>(
    (resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout)
        window.removeEventListener("message", receive)
        options.signal?.removeEventListener("abort", abort)
        window.removeEventListener("pagehide", abort)
      }

      const abort = () => {
        cleanup()
        reject(new WebPanelError("aborted", "Panel connection was cancelled."))
      }

      const receive = (event: MessageEvent<unknown>) => {
        if (event.source !== window.parent) return
        const data = event.data

        if (!isObject(data) || data.type !== "omnixa:panel:init") return

        if (
          !isString(data.mountID) ||
          !data.mountID ||
          data.mountID.length > 128 ||
          !isNumber(data.epoch) ||
          !Number.isSafeInteger(data.epoch) ||
          data.epoch < 1 ||
          event.ports.length !== 1
        ) {
          for (const port of event.ports) port.close()
          cleanup()
          reject(new WebPanelError("invalid_output", "Invalid panel initialization."))

          return
        }

        cleanup()
        resolve({ mountID: data.mountID, epoch: data.epoch, port: event.ports[0] })
      }

      const timeout = setTimeout(() => {
        cleanup()
        reject(new WebPanelError("timeout", "The host did not initialize this panel."))
      }, 5_000)

      window.addEventListener("message", receive)
      window.addEventListener("pagehide", abort, { once: true })
      options.signal?.addEventListener("abort", abort, { once: true })
    },
  )

  const controller = new AbortController()

  const pending = new Map<
    string,
    { readonly resolve: (value: Json) => void; readonly reject: (error: WebPanelError) => void }
  >()

  const listeners = new Set<(update: Update) => void>()
  let sequence = 0

  const close = (reason = new WebPanelError("closed", "Panel connection closed.")) => {
    if (controller.signal.aborted) return
    controller.abort(reason)
    init.port.removeEventListener("message", receive)
    init.port.removeEventListener("messageerror", invalid)
    init.port.close()
    window.removeEventListener("pagehide", unload)
    options.signal?.removeEventListener("abort", abort)

    for (const entry of pending.values()) entry.reject(reason)
    listeners.clear()
  }

  const invalid = () => close(new WebPanelError("invalid_output", "Invalid host response."))
  const abort = () => close(new WebPanelError("aborted", "Panel connection was cancelled."))
  const unload = () => close()

  const receive = (event: MessageEvent<unknown>) => {
    const frame = event.data

    if (!isObject(frame)) return invalid()

    // A delayed frame for another epoch cannot settle a current request or revoke it.
    if (frame.mountID !== init.mountID || frame.epoch !== init.epoch) return

    if (!jsonFrame(frame) || size(frame) > 256 * 1024) return invalid()

    if (frame.event === "revoked") return close(new WebPanelError("closed", "The host revoked this panel."))

    if (isString(frame.event)) {
      const update = decodeUpdate(frame.event, frame.payload)

      if (!update) return invalid()

      for (const listener of listeners) listener(update)

      return
    }

    if (!isString(frame.id)) return invalid()
    const call = pending.get(frame.id)

    if (!call) return

    if (frame.ok === true && frame.result !== undefined) {
      call.resolve(frame.result)

      return
    }

    if (frame.ok === false && object(frame.error) && errorCode(frame.error.code) && isString(frame.error.message)) {
      call.reject(new WebPanelError(frame.error.code, frame.error.message))

      return
    }

    invalid()
  }

  const request = (method: string, params?: Json, signal?: AbortSignal): Promise<Json> => {
    if (controller.signal.aborted) return Promise.reject(new WebPanelError("closed", "Panel connection closed."))

    if (signal?.aborted) return Promise.reject(new WebPanelError("aborted", "Panel call was cancelled."))

    if (pending.size >= 8) return Promise.reject(new WebPanelError("rate_limited", "Too many panel calls are pending."))
    const id = `p-${++sequence}`
    const header = { mountID: init.mountID, epoch: init.epoch, id, method }
    const frame = params === undefined ? header : { ...header, params }

    if (!jsonFrame(frame)) return Promise.reject(new WebPanelError("invalid_input", "Panel input must be JSON."))

    if (size(frame) > 256 * 1024)
      return Promise.reject(new WebPanelError("payload_too_large", "Panel input exceeds the bridge limit."))

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout)
        signal?.removeEventListener("abort", abortCall)
        pending.delete(id)
      }

      const fail = (error: WebPanelError) => {
        cleanup()
        reject(error)
      }

      const abortCall = () => fail(new WebPanelError("aborted", "Panel call was cancelled."))

      // The host owns a 30-second management deadline. This also bounds a silently lost port.
      const timeout = setTimeout(
        () => fail(new WebPanelError("timeout", "The host did not answer this panel call.")),
        31_000,
      )

      pending.set(id, {
        resolve: (value) => {
          cleanup()
          resolve(value)
        },
        reject: fail,
      })
      signal?.addEventListener("abort", abortCall, { once: true })

      try {
        init.port.postMessage(frame)
      } catch {
        close(new WebPanelError("unavailable", "Panel transport failed."))
      }
    })
  }

  init.port.addEventListener("message", receive)
  init.port.addEventListener("messageerror", invalid)
  init.port.start()
  options.signal?.addEventListener("abort", abort, { once: true })
  window.addEventListener("pagehide", unload, { once: true })

  if (options.signal?.aborted) abort()

  const ready = await request("host.ready").catch((cause: unknown) => {
    close()
    throw cause
  })

  if (
    !object(ready) ||
    !isString(ready.theme) ||
    !isString(ready.locale) ||
    !Array.isArray(ready.capabilities) ||
    !ready.capabilities.every(isString)
  ) {
    invalid()
    throw new WebPanelError("invalid_output", "Invalid host handshake.")
  }

  return {
    ready: Object.freeze({
      theme: ready.theme,
      locale: ready.locale,
      capabilities: Object.freeze([...ready.capabilities]),
    }),
    signal: controller.signal,
    management: {
      call: async (method, input, callOptions) => {
        const reply = await request(
          "management.rpc.call",
          input === undefined ? { method } : { method, input },
          callOptions?.signal,
        )

        if (!object(reply)) throw new WebPanelError("invalid_output", "Invalid management response.")

        return reply.output
      },
    },
    storage: {
      get: async (key) => {
        const reply = await request("panel.storage.get", { key })

        if (!object(reply) || !isBoolean(reply.found) || reply.value === undefined)
          throw new WebPanelError("invalid_output", "Invalid storage response.")

        return reply.found ? reply.value : undefined
      },
      set: async (key, value) => {
        await request("panel.storage.set", { key, value })
      },
      delete: async (key) => {
        await request("panel.storage.delete", { key })
      },
    },
    session: {
      read: async (maxMessages) => {
        const result = context(await request("session.context.read", maxMessages === undefined ? {} : { maxMessages }))

        if (!result) throw new WebPanelError("invalid_output", "Invalid session response.")

        return result
      },
      propose: async (text) => {
        const reply = await request("session.intent.propose", { kind: "prefill_prompt", text })

        if (!object(reply) || !isString(reply.proposalID) || reply.status !== "pending_user_confirmation")
          throw new WebPanelError("invalid_output", "Invalid proposal response.")

        return { proposalID: reply.proposalID, status: reply.status }
      },
    },
    resize: async (height) => {
      await request("host.resize", { height })
    },
    onUpdate: (listener) => {
      if (!controller.signal.aborted) listeners.add(listener)

      return () => {
        listeners.delete(listener)
      }
    },
    close: () => close(),
  }
}

function object(value: Json): value is { readonly [key: string]: Json } {
  return isObject(value)
}

function jsonFrame<T extends Record<string, unknown>>(value: T): value is T & { readonly [key: string]: Json } {
  return json(value, 0, new Set())
}

function json<T>(value: T, depth: number, ancestors: Set<object>): value is T & Json {
  if (value === null || isString(value) || isBoolean(value)) return true

  if (isNumber(value)) return Number.isFinite(value)

  if (!isObjectOrArray(value) || depth > 64 || ancestors.has(value)) return false
  const prototype = Object.getPrototypeOf(value)

  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return false
  ancestors.add(value)
  const valid = Object.values(value).every((item) => json(item, depth + 1, ancestors))
  ancestors.delete(value)

  return valid
}

function size(value: Json) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

function errorCode(value: Json): value is ErrorCode {
  return ["unauthorized", "invalid_input", "invalid_output", "payload_too_large", "rate_limited", "unavailable"].some(
    (code) => code === value,
  )
}

function context(value: Json): SessionContext | undefined {
  if (
    !object(value) ||
    !isString(value.sessionID) ||
    !isString(value.title) ||
    !isString(value.directory) ||
    !Array.isArray(value.messages)
  )
    return undefined

  const messages = value.messages.flatMap((item): SessionContext["messages"][number][] =>
    object(item) && isString(item.id) && (item.role === "user" || item.role === "assistant") && isString(item.text)
      ? [{ id: item.id, role: item.role, text: item.text }]
      : [],
  )

  if (messages.length !== value.messages.length) return undefined

  return { sessionID: value.sessionID, title: value.title, directory: value.directory, messages }
}

function decodeUpdate(event: string, payload: Json): Update | undefined {
  if (!object(payload)) return undefined

  if (event === "theme" && isString(payload.theme)) return { type: "theme", theme: payload.theme }

  if (event === "locale" && isString(payload.locale)) return { type: "locale", locale: payload.locale }

  if (event !== "session.context") return undefined
  const value = context(payload)

  return value ? { type: "session.context", context: value } : undefined
}
