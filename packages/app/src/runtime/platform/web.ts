import { Option, Schema } from "effect"
import type { Definition } from "@omnixa/gui-extensions/sdk"
import { extensionEnabled, type Bridge, type BridgeMessage, type EnableState } from "@omnixa/gui-extensions/sdk/bridge"
import { builtins } from "@/runtime/extension/builtins"
import { createBrowserDraftStore } from "@/runtime/persistence/drafts"
import type { Platform } from "./platform"

const WEB_EXTENSION_STORAGE_KEY = "omnixa.web.gui-extensions.v1"

const EnableStateRows = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      enabled: Schema.Boolean,
    }),
  ),
)

function readWebEnableState(): readonly EnableState[] {
  if (typeof window === "undefined") return []
  const raw = window.localStorage.getItem(WEB_EXTENSION_STORAGE_KEY)

  if (!raw) return []

  return Option.getOrElse(Schema.decodeUnknownOption(EnableStateRows)(raw), () => [])
}

function writeWebEnableState(rows: readonly EnableState[]) {
  if (typeof window === "undefined") return
  window.localStorage.setItem(WEB_EXTENSION_STORAGE_KEY, JSON.stringify(rows))
}

function createWebExtensionBridge(version: string): Bridge {
  const listeners = new Set<(message: BridgeMessage) => void>()
  const webBuiltins = builtins.filter((definition: Definition) => !definition.os)

  const listInstalled = () => {
    const state = readWebEnableState()

    return webBuiltins.map((definition) => ({
      id: definition.id,
      name: definition.id,
      version,
      builtin: true,
      enabled: extensionEnabled(definition, state),
    }))
  }

  const broadcast = () => {
    const message: BridgeMessage = { type: "extensions", list: listInstalled() }
    listeners.forEach((listener) => listener(message))
  }

  const setEnabled = (id: string, enabled: boolean) => {
    const current = readWebEnableState().filter((item) => item.id !== id)
    writeWebEnableState([...current, { id, enabled }])
    broadcast()
  }

  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      if (event.key === WEB_EXTENSION_STORAGE_KEY) broadcast()
    })
  }

  const unsupported = () => Promise.reject(new Error("Desktop extension host is unavailable on web"))

  return {
    packaged: !import.meta.env.DEV,
    call: unsupported,
    subscribe: async () => ({ available: false }),
    on(listener) {
      listeners.add(listener)

      return () => {
        listeners.delete(listener)
      }
    },
    embed() {},
    capture: async () => undefined,
    runMenubarItem() {},
    configure() {},
    manager: {
      get initial() {
        return Promise.resolve(readWebEnableState())
      },
      list: async () => listInstalled(),
      enable: async (id) => setEnabled(id, true),
      disable: async (id) => setEnabled(id, false),
      reload: async () => broadcast(),
      install: unsupported,
      remove: unsupported,
      source: unsupported,
      asset: () => "",
    },
  }
}

export function createWebPlatform(version: string) {
  const platform: Platform = {
    platform: "web",
    draftStore: createBrowserDraftStore(),
    extensions: createWebExtensionBridge(version),
    version,
    openExternal(value) {
      if (!URL.canParse(value)) return
      const url = new URL(value)

      if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:") return
      window.open(url.href, "_blank", "noopener,noreferrer")
    },
    restart: async () => window.location.reload(),
    async notify(title, description, onClick) {
      if (!("Notification" in window)) return

      const permission =
        Notification.permission === "default"
          ? await Notification.requestPermission().catch(() => "denied")
          : Notification.permission

      if (permission !== "granted") return

      if (document.visibilityState === "visible" && document.hasFocus()) return

      const notification = new Notification(title, {
        body: description ?? "",
      })

      notification.onclick = () => {
        window.focus()
        onClick?.()
        notification.close()
      }
    },
  }

  return {
    platform,
    currentServerUrl: getCurrentServerUrl(),
  }
}

function getCurrentServerUrl() {
  if (import.meta.env.VITE_OMNIXA_SERVER_MODE === "none") return undefined

  if (import.meta.env.DEV) {
    const loopback =
      location.hostname === "localhost" || location.hostname === "[::1]" || location.hostname.startsWith("127.")

    const host = import.meta.env.VITE_OMNIXA_SERVER_HOST ?? (loopback ? location.hostname : "localhost")

    return `http://${host}:${import.meta.env.VITE_OMNIXA_SERVER_PORT ?? "4096"}`
  }

  return location.origin
}
