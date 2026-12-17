import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  useContext,
  type Accessor,
  type ParentProps,
} from "solid-js"
import type {
  WebPanelBridgeClient,
  WebPanelInstalledSummary,
  WebPanelListResult,
  WebPanelPrefillEvent,
} from "@omnixa/gui-extensions/sdk/bridge"
import { useTheme } from "@omnixa/ui/theme/context"
import { usePlatform } from "@/runtime/platform/platform"

export type WebPanelRuntime = {
  readonly bridge: WebPanelBridgeClient | undefined
  readonly state: Accessor<WebPanelListResult | undefined>
  readonly activeSidePanels: Accessor<readonly WebPanelInstalledSummary[]>
  readonly refresh: () => Promise<void>
}

const fallbackRuntime: WebPanelRuntime = {
  bridge: undefined,
  state: () => undefined,
  activeSidePanels: () => [],
  refresh: async () => undefined,
}

const WebPanelRuntimeContext = createContext<WebPanelRuntime>(fallbackRuntime)

export function useWebPanelRuntime() {
  return useContext(WebPanelRuntimeContext)
}

/**
 * Tracks installed & enabled `omnixa.gui-extension/2` Web Panels from the trusted desktop bridge,
 * syncs host theme changes, and routes confirmed `session.intent.propose` prefills to the target session.
 */
export function createWebPanelRuntime(input: {
  readonly bridge: WebPanelBridgeClient | undefined
  readonly themeMode: Accessor<string>
  readonly applyPrefill?: (event: WebPanelPrefillEvent) => void | Promise<unknown>
}): WebPanelRuntime {
  const bridge = input.bridge
  const [state, setState] = createSignal<WebPanelListResult>()
  let disposed = false

  const refresh = async () => {
    if (!bridge) return
    const next = await bridge.list().catch(() => undefined)
    if (!disposed && next) setState(next)
  }

  if (bridge) {
    void refresh()
    const stopChanged = bridge.onChanged(() => void refresh())
    const stopPrefill = bridge.onApplyPrefill((event) => {
      void Promise.resolve(input.applyPrefill?.(event)).catch(() => undefined)
    })
    onCleanup(() => {
      disposed = true
      stopChanged()
      stopPrefill()
    })
  }

  createEffect(() => {
    if (!bridge) return
    bridge.notifyHost({ theme: input.themeMode() })
  })

  const activeSidePanels = createMemo(() => {
    const current = state()
    if (!current || current.packaged) return []
    return current.panels.filter(
      (panel) => panel.enabled && !!panel.activeDigest && !panel.blockedReason && panel.slot === "side_panel",
    )
  })

  return { bridge, state, activeSidePanels, refresh }
}

/** Provides `WebPanelRuntime` across the Solid application tree using platform bridge and theme state. */
export function WebPanelRuntimeProvider(
  props: ParentProps<{
    readonly applyPrefill?: (event: WebPanelPrefillEvent) => void | Promise<unknown>
  }>,
) {
  const bridge = usePlatform().extensions?.webPanels
  const theme = useTheme()
  const runtime = createWebPanelRuntime({
    bridge,
    themeMode: () => theme.mode(),
    applyPrefill: props.applyPrefill,
  })

  return <WebPanelRuntimeContext.Provider value={runtime}>{props.children}</WebPanelRuntimeContext.Provider>
}
