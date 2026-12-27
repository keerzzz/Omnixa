import { describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import type { WebPanelBridgeClient, WebPanelListResult, WebPanelPrefillEvent } from "@omnixa/gui-extensions/sdk/bridge"
import { createWebPanelRuntime } from "../src/runtime/extension/web-panel-host"

describe("G01-c createWebPanelRuntime", () => {
  test("filters enabled non-blocked side_panel extensions, syncs theme updates, admits packaged builds, and routes confirmed prefills", async () => {
    let listResult: WebPanelListResult = {
      packaged: false,
      startupBlocked: [],
      panels: [
        {
          id: "acme.active",
          name: "Active Panel",
          version: "1.0.0",
          slot: "side_panel",
          title: "Active Panel",
          activeDigest: "a".repeat(64),
          enabled: true,
          revision: 1,
          versions: [],
        },
        {
          id: "acme.blocked",
          name: "Blocked Panel",
          version: "1.0.0",
          slot: "side_panel",
          title: "Blocked Panel",
          activeDigest: "b".repeat(64),
          enabled: true,
          revision: 1,
          blockedReason: "invalid_grant_or_integrity",
          versions: [],
        },
        {
          id: "acme.disabled",
          name: "Disabled Panel",
          version: "1.0.0",
          slot: "side_panel",
          title: "Disabled Panel",
          enabled: false,
          revision: 1,
          versions: [],
        },
        {
          id: "acme.mgmt",
          name: "Management Panel",
          version: "1.0.0",
          slot: "management_page",
          title: "Management Panel",
          activeDigest: "c".repeat(64),
          enabled: true,
          revision: 1,
          versions: [],
        },
      ],
    }

    const changedListeners = new Set<() => void>()
    const prefillListeners = new Set<(event: WebPanelPrefillEvent) => void>()
    const themeNotifications: { readonly theme?: string; readonly locale?: string }[] = []
    const appliedPrefills: WebPanelPrefillEvent[] = []
    const [themeMode, setThemeMode] = createSignal("dark")

    const bridge: WebPanelBridgeClient = {
      preview: async () => {
        throw new Error("unused")
      },
      list: async () => listResult,
      install: async () => {
        throw new Error("unused")
      },
      authorize: async () => {
        throw new Error("unused")
      },
      enable: async () => {
        throw new Error("unused")
      },
      disable: async () => undefined,
      revoke: async () => undefined,
      remove: async () => undefined,
      migrateStorage: async () => ({ copiedKeys: 0, copiedBytes: 0 }),
      previewPurge: async () => {
        throw new Error("unused")
      },
      purgeStorage: async () => {
        throw new Error("unused")
      },
      mount: async () => {
        throw new Error("unused")
      },
      managementStatus: async () => ({ available: false, reason: "unused" }),
      managementMount: async () => {
        throw new Error("unused")
      },
      updateTarget: async () => null,
      setHidden: async () => null,
      reportMountFailure: async () => {
        throw new Error("unused")
      },
      unmount: async () => undefined,
      handoffPort: async () => ({ granted: false }),
      confirmProposal: async () => ({ applied: false }),
      notifyHost: (input) => {
        themeNotifications.push(input)
      },
      onChanged(listener) {
        changedListeners.add(listener)

        return () => changedListeners.delete(listener)
      },
      onMountInvalidated: () => () => undefined,
      onResized: () => () => undefined,
      onProposalPending: () => () => undefined,
      onApplyPrefill(listener) {
        prefillListeners.add(listener)

        return () => prefillListeners.delete(listener)
      },
      onPort: () => () => undefined,
    }

    const root = createRoot((dispose) => ({
      runtime: createWebPanelRuntime({
        bridge,
        themeMode,
        applyPrefill: (event) => {
          appliedPrefills.push(event)
        },
      }),
      dispose,
    }))

    try {
      await Promise.resolve()
      await Promise.resolve()

      expect(root.runtime.activeSidePanels().map((p) => p.id)).toEqual(["acme.active"])
      // Management pages never enter the side-panel launcher.
      expect(root.runtime.state()?.panels.map((p) => [p.id, p.slot])).toContainEqual(["acme.mgmt", "management_page"])
      expect(themeNotifications).toEqual([{ theme: "dark" }])

      setThemeMode("light")
      expect(themeNotifications).toEqual([{ theme: "dark" }, { theme: "light" }])

      // Packaged builds admit /2 side panels once enabled and unblocked (G01-d); blocked/disabled stay filtered
      listResult = { ...listResult, packaged: true }
      changedListeners.forEach((fn) => fn())
      await Promise.resolve()
      await Promise.resolve()
      expect(root.runtime.activeSidePanels().map((p) => p.id)).toEqual(["acme.active"])

      // Confirmed prefill routing delivers only explicit host-forwarded prefill events
      const prefill: WebPanelPrefillEvent = {
        mountID: "m-1",
        epoch: 1,
        extensionID: "acme.active",
        target: { serverID: "srv-1", serverAttempt: 1, locationDirectory: "/repo" },
        text: "Review diff",
      }

      prefillListeners.forEach((fn) => fn(prefill))
      expect(appliedPrefills).toEqual([prefill])
    } finally {
      root.dispose()
      expect(changedListeners.size).toBe(0)
      expect(prefillListeners.size).toBe(0)
    }
  })
})
