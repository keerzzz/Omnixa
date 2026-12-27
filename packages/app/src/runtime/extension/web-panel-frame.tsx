import { createEffect, createMemo, createSignal, For, onCleanup, Show, type Accessor } from "solid-js"
import type { Types } from "effect"
import type { MountedSession } from "@omnixa/gui-extensions/sdk"
import type { WebPanelMountInfo, WebPanelMountTarget, WebPanelProposalEvent } from "@omnixa/gui-extensions/sdk/bridge"
import { Button } from "@omnixa/ui/button"
import { useLanguage } from "@/runtime/i18n/language"
import { useWebPanelRuntime } from "./web-panel-host"

function sameTarget(a: WebPanelMountTarget | undefined, b: WebPanelMountTarget | undefined) {
  if (!a || !b) return a === b

  return (
    a.serverID === b.serverID &&
    a.serverAttempt === b.serverAttempt &&
    a.locationDirectory === b.locationDirectory &&
    a.locationWorkspaceID === b.locationWorkspaceID &&
    a.sessionID === b.sessionID
  )
}

/**
 * Isolated `<iframe sandbox="allow-scripts">` host container for an active `omnixa.gui-extension/2` Web Panel.
 * Never grants `allow-same-origin`, `allow-popups`, `allow-downloads`, or `allow-top-navigation`, transfers
 * `MessageChannel` ports once per `(mountID, epoch)`, and renders host-owned `session.intent.propose` approvals.
 */
export function WebPanelFrame(props: {
  readonly extensionId: string
  readonly session: MountedSession
  readonly visible: Accessor<boolean>
}) {
  const runtime = useWebPanelRuntime()
  const language = useLanguage()
  const bridge = runtime.bridge

  const target = createMemo<WebPanelMountTarget | undefined>(() => {
    const directory = props.session.location?.directory

    if (!directory) return undefined

    const value: Types.Mutable<WebPanelMountTarget> = {
      serverID: props.session.server.id,
      serverAttempt: props.session.server.attempt,
      locationDirectory: directory,
    }

    const workspaceID = props.session.location?.workspaceID

    if (workspaceID !== undefined) value.locationWorkspaceID = workspaceID

    if (props.session.id !== undefined) value.sessionID = props.session.id

    return value
  })

  const [mount, setMount] = createSignal<WebPanelMountInfo>()
  const [invalidatedReason, setInvalidatedReason] = createSignal<string>()
  const [proposals, setProposals] = createSignal<readonly WebPanelProposalEvent[]>([])
  const [panelHeight, setPanelHeight] = createSignal<number>()
  const [reloadNonce, setReloadNonce] = createSignal(0)

  let iframeEl: HTMLIFrameElement | undefined
  let mountGen = 0
  let currentMount: WebPanelMountInfo | undefined
  let lastTarget: WebPanelMountTarget | undefined
  let handedOffEpoch: string | undefined
  let disposed = false

  const clearPendingForInvalidation = (reason?: string) => {
    setProposals([])
    setPanelHeight(undefined)
    handedOffEpoch = undefined

    if (reason) setInvalidatedReason(reason)
  }

  const doUnmount = (active: WebPanelMountInfo | undefined) => {
    if (!active || !bridge) return
    currentMount = undefined
    setMount(undefined)
    clearPendingForInvalidation()
    void bridge.unmount(active.mountID).catch(() => undefined)
  }

  if (bridge) {
    const stopPort = bridge.onPort((transfer) => {
      const active = currentMount

      // The host fans out one transferable port to all listeners in the window. Only its owner may close it.
      if (!active || transfer.mountID !== active.mountID) return

      if (transfer.epoch !== active.epoch || transfer.entryUrl !== active.entryUrl) {
        transfer.port.close()

        return
      }

      const key = `${active.mountID}:${active.epoch}`

      if (handedOffEpoch === key) {
        transfer.port.close()

        return
      }

      const targetWindow = iframeEl?.contentWindow

      if (!targetWindow) {
        transfer.port.close()

        return
      }

      handedOffEpoch = key
      targetWindow.postMessage({ type: "omnixa:panel:init", mountID: active.mountID, epoch: active.epoch }, "*", [
        transfer.port,
      ])
    })

    const stopInvalidated = bridge.onMountInvalidated((event) => {
      const active = currentMount

      if (!active || event.mountID !== active.mountID) return

      if (event.reason === "target_changed" || event.reason === "hidden") return
      currentMount = undefined
      setMount(undefined)
      clearPendingForInvalidation(event.reason)
    })

    const stopResized = bridge.onResized((event) => {
      const active = currentMount

      if (!active || event.mountID !== active.mountID) return
      setPanelHeight(Math.max(0, Math.min(10_000, event.height)))
    })

    const stopProposal = bridge.onProposalPending((proposal) => {
      const active = currentMount

      if (!active || proposal.mountID !== active.mountID || proposal.epoch !== active.epoch) return
      setProposals((prev) => [...prev.filter((item) => item.proposalID !== proposal.proposalID), proposal])
    })

    onCleanup(() => {
      disposed = true
      stopPort()
      stopInvalidated()
      stopResized()
      stopProposal()
      doUnmount(currentMount)
    })
  }

  // Initial mount / manual reload / target updates & visibility transitions.
  createEffect(() => {
    void reloadNonce()
    const nextTarget = target()
    const isVisible = props.visible()

    if (!bridge || !nextTarget) {
      if (currentMount) doUnmount(currentMount)
      lastTarget = nextTarget

      return
    }

    if (!currentMount) {
      if (!isVisible) return
      const gen = ++mountGen
      lastTarget = nextTarget
      setInvalidatedReason(undefined)
      void bridge
        .mount(props.extensionId, nextTarget)
        .then((created) => {
          if (disposed || gen !== mountGen) {
            void bridge.unmount(created.mountID).catch(() => undefined)

            return
          }

          currentMount = created
          handedOffEpoch = undefined
          setMount(created)
        })
        .catch((cause: unknown) => {
          if (disposed || gen !== mountGen) return
          setInvalidatedReason(cause instanceof Error ? cause.message : "unavailable")
        })

      return
    }

    if (!isVisible) {
      const active = currentMount
      clearPendingForInvalidation()
      void bridge
        .setHidden(active.mountID, true)
        .then(() => {
          if (currentMount?.mountID === active.mountID) {
            setMount((prev) => (prev ? { ...prev, entryUrl: "" } : undefined))
          }
        })
        .catch(() => undefined)

      return
    }

    if (mount()?.entryUrl === "") {
      const active = currentMount
      void bridge
        .setHidden(active.mountID, false)
        .then((shown) => {
          if (disposed || currentMount?.mountID !== active.mountID) return

          if (!shown) {
            currentMount = undefined
            setMount(undefined)
            setReloadNonce((n) => n + 1)

            return
          }

          currentMount = shown
          handedOffEpoch = undefined
          setMount(shown)
        })
        .catch(() => undefined)

      return
    }

    if (!sameTarget(lastTarget, nextTarget)) {
      const active = currentMount
      lastTarget = nextTarget
      clearPendingForInvalidation()
      void bridge
        .updateTarget(active.mountID, nextTarget)
        .then((updated) => {
          if (disposed || currentMount?.mountID !== active.mountID) return

          if (!updated) {
            currentMount = undefined
            setMount(undefined)
            setInvalidatedReason("target_changed")

            return
          }

          currentMount = updated
          handedOffEpoch = undefined
          setMount(updated)
        })
        .catch(() => undefined)
    }
  })

  const handleLoad = () => {
    const active = currentMount

    if (!bridge || !active || !active.entryUrl) return
    void bridge
      .handoffPort(active.mountID, active.epoch)
      .then((res) => {
        if (!res.granted && currentMount?.mountID === active.mountID && currentMount.epoch === active.epoch) {
          void bridge
            .reportMountFailure({
              extensionId: active.extensionID,
              contentDigest: active.contentDigest,
              revision: active.revision,
              reason: "port_handoff_rejected",
            })
            .catch(() => undefined)
          currentMount = undefined
          setMount(undefined)
          setInvalidatedReason("port_handoff_rejected")
        }
      })
      .catch(() => undefined)
  }

  const handleError = () => {
    const active = currentMount

    if (!bridge || !active) return
    void bridge
      .reportMountFailure({
        extensionId: active.extensionID,
        contentDigest: active.contentDigest,
        revision: active.revision,
        reason: "iframe_load_error",
      })
      .catch(() => undefined)
    currentMount = undefined
    setMount(undefined)
    setInvalidatedReason("iframe_load_error")
  }

  const confirmProposal = (proposal: WebPanelProposalEvent) => {
    if (!bridge) return
    void bridge.confirmProposal(proposal.mountID, proposal.epoch, proposal.proposalID).finally(() => {
      setProposals((prev) => prev.filter((item) => item.proposalID !== proposal.proposalID))
    })
  }

  return (
    <div class="flex h-full min-h-0 w-full flex-col overflow-hidden" data-slot="web-panel-host">
      <Show when={!target()}>
        <div class="p-4 text-13-regular text-text-weak">{language.t("settings.webPanel.panel.requiresLocation")}</div>
      </Show>

      <Show when={target()}>
        <For each={proposals()}>
          {(proposal) => (
            <div
              class="flex flex-col gap-2 border-b border-border-weak-base bg-surface-raised-base p-3 text-13-regular"
              data-slot="web-panel-proposal"
            >
              <div class="font-medium text-text-strong">
                {language.t("settings.webPanel.proposal.title", { extension: proposal.extensionID })}
              </div>
              <pre class="max-h-24 overflow-auto whitespace-pre-wrap rounded bg-surface-base p-2 text-12-regular text-text-base">
                {proposal.text}
              </pre>
              <div class="flex flex-wrap gap-2">
                <Button size="small" variant="contrast" onClick={() => confirmProposal(proposal)}>
                  {language.t("settings.webPanel.proposal.apply")}
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  onClick={() => setProposals((prev) => prev.filter((item) => item.proposalID !== proposal.proposalID))}
                >
                  {language.t("settings.webPanel.proposal.dismiss")}
                </Button>
              </div>
            </div>
          )}
        </For>

        <Show when={invalidatedReason()}>
          {(reason) => (
            <div class="flex flex-col gap-2 p-4 text-13-regular text-text-weak">
              <span>{language.t("settings.webPanel.panel.invalidated", { reason: reason() })}</span>
              <div>
                <Button size="small" variant="outline" onClick={() => setReloadNonce((n) => n + 1)}>
                  {language.t("settings.webPanel.panel.reload")}
                </Button>
              </div>
            </div>
          )}
        </Show>

        <Show
          when={mount()?.entryUrl}
          fallback={
            !invalidatedReason() && (
              <div class="p-4 text-13-regular text-text-weak">{language.t("settings.webPanel.panel.loading")}</div>
            )
          }
        >
          {(url) => (
            <iframe
              ref={(el) => {
                iframeEl = el
              }}
              src={url()}
              title={mount()?.title ?? props.extensionId}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              class="block min-h-0 w-full flex-1 border-0 bg-transparent"
              style={panelHeight() !== undefined ? { height: `${panelHeight()}px`, flex: "none" } : undefined}
              onLoad={handleLoad}
              onError={handleError}
            />
          )}
        </Show>
      </Show>
    </div>
  )
}
