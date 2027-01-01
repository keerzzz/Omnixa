import { createEffect, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type {
  WebPanelBridgeClient,
  WebPanelInstalledSummary,
  WebPanelMountInfo,
  WebPanelMountTarget,
} from "@omnixa/gui-extensions/sdk/bridge"
import { Button } from "@omnixa/ui/button"
import { useLanguage } from "@/runtime/i18n/language"

type ManagementBridge = Pick<
  WebPanelBridgeClient,
  "managementStatus" | "managementMount" | "handoffPort" | "onPort" | "onMountInvalidated" | "unmount"
>

export type ManagementTargetOption = {
  readonly key: string
  readonly serverID: string
  readonly serverAttempt: number
  readonly locationDirectory: string
}

/**
 * Extension-details management entry for one installed `management_page` extension.
 * Availability is evaluated by Desktop main against the authoritative backend binding; the page is only mounted
 * after the user clicks Manage and the entry reports available. This is not a `SettingsPage` and has no other entry.
 */
export function WebPanelManagementEntry(props: {
  readonly bridge: ManagementBridge
  readonly panel: WebPanelInstalledSummary
  readonly targets: readonly ManagementTargetOption[]
}) {
  const language = useLanguage()

  const [state, setState] = createStore<{
    selected: string
    opening?: string
    error: string
    session?: { key: string; target: WebPanelMountTarget }
  }>({ selected: "", error: "" })

  const currentTarget = () => props.targets.find((item) => item.key === state.selected) ?? props.targets[0]
  let generation = 0

  const close = () => {
    generation++
    setState({ opening: undefined, session: undefined, error: "" })
  }

  createEffect(() => {
    const key = state.session?.key ?? state.opening

    if (key && currentTarget()?.key !== key) close()
  })

  const hide = () => {
    if (document.hidden) close()
  }

  document.addEventListener("visibilitychange", hide)
  onCleanup(() => {
    generation++
    document.removeEventListener("visibilitychange", hide)
  })

  const open = async () => {
    if (state.opening || state.session || document.hidden) return
    const target = currentTarget()

    if (!target) return
    const ticket = ++generation

    const captured = {
      serverID: target.serverID,
      serverAttempt: target.serverAttempt,
      locationDirectory: target.locationDirectory,
    }

    setState({ opening: target.key, error: "" })

    try {
      const status = await props.bridge.managementStatus(props.panel.id, captured)

      if (ticket !== generation || currentTarget()?.key !== target.key) return

      if (!status.available) {
        setState(
          "error",
          language.t("settings.webPanel.management.unavailable", { reason: status.reason ?? "unknown" }),
        )

        return
      }

      setState("session", { key: target.key, target: captured })
    } catch {
      if (ticket === generation) setState("error", language.t("settings.webPanel.management.mountFailed"))
    } finally {
      if (ticket === generation) setState("opening", undefined)
    }
  }

  return (
    <Show when={props.panel.slot === "management_page"}>
      <div class="flex flex-col gap-2 border-t border-border-weak-base pt-2">
        <Show
          when={props.targets.length > 0}
          fallback={<p class="text-12-regular text-text-weak">{language.t("settings.webPanel.management.noTarget")}</p>}
        >
          <div class="flex flex-wrap items-center gap-2">
            <label class="text-12-regular text-text-weak" for={`web-panel-management-target-${props.panel.id}`}>
              {language.t("settings.webPanel.management.target")}
            </label>
            <select
              id={`web-panel-management-target-${props.panel.id}`}
              class="max-w-full rounded-md border border-border-weak-base bg-surface-base p-1 text-12-regular"
              value={currentTarget()?.key ?? ""}
              onChange={(event) => {
                close()
                setState("selected", event.currentTarget.value)
              }}
            >
              <For each={props.targets}>
                {(target) => (
                  <option value={target.key}>
                    {language.t("settings.webPanel.management.targetOption", {
                      server: target.serverID,
                      directory: target.locationDirectory,
                    })}
                  </option>
                )}
              </For>
            </select>
            <Button
              type="button"
              size="small"
              variant="contrast"
              disabled={!currentTarget() || !!state.opening || !!state.session}
              onClick={() => void open()}
            >
              {state.opening
                ? language.t("settings.webPanel.management.checking")
                : language.t("settings.webPanel.management.open")}
            </Button>
          </div>
        </Show>

        <Show when={state.error}>
          {(message) => (
            <p role="alert" class="text-12-regular text-text-danger-base">
              {message()}
            </p>
          )}
        </Show>

        <Show when={state.session} keyed>
          {(current) => (
            <WebPanelManagementView
              bridge={props.bridge}
              extensionId={props.panel.id}
              title={props.panel.title}
              target={current.target}
              onClose={close}
            />
          )}
        </Show>
      </div>
    </Show>
  )
}

/** Dedicated management view: mounts the isolated management page and owns its single-use port handoff. */
function WebPanelManagementView(props: {
  readonly bridge: ManagementBridge
  readonly extensionId: string
  readonly title: string
  readonly target: WebPanelMountTarget
  readonly onClose: () => void
}) {
  const language = useLanguage()
  const [view, setView] = createStore<{ mount?: WebPanelMountInfo; error: string }>({ error: "" })

  let iframeEl: HTMLIFrameElement | undefined
  let currentMount: WebPanelMountInfo | undefined
  let handedOffEpoch: string | undefined
  let disposed = false
  let generation = 0

  const fail = (message: string) => {
    const active = currentMount
    currentMount = undefined
    setView({ mount: undefined, error: message })

    if (active) void props.bridge.unmount(active.mountID).catch(() => undefined)
  }

  const open = () => {
    const gen = ++generation
    setView("error", "")
    handedOffEpoch = undefined
    void props.bridge
      .managementMount(props.extensionId, props.target)
      .then((created) => {
        if (disposed || gen !== generation) {
          void props.bridge.unmount(created.mountID).catch(() => undefined)

          return
        }

        currentMount = created
        setView("mount", created)
      })
      .catch((cause: unknown) => {
        if (disposed || gen !== generation) return
        fail(
          cause instanceof Error && "code" in cause && cause.code === "aborted"
            ? language.t("settings.webPanel.management.switchCanceled")
            : language.t("settings.webPanel.management.mountFailed"),
        )
      })
  }

  const stopPort = props.bridge.onPort((transfer) => {
    const active = currentMount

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
      fail(language.t("settings.webPanel.management.portHandoffRejected"))

      return
    }

    handedOffEpoch = key
    targetWindow.postMessage({ type: "omnixa:panel:init", mountID: active.mountID, epoch: active.epoch }, "*", [
      transfer.port,
    ])
  })

  const stopInvalidated = props.bridge.onMountInvalidated((event) => {
    const active = currentMount

    if (!active || event.mountID !== active.mountID || event.epoch !== active.epoch) return
    currentMount = undefined
    fail(language.t("settings.webPanel.management.invalidated", { reason: event.reason }))
  })

  onCleanup(() => {
    disposed = true
    stopPort()
    stopInvalidated()

    if (currentMount) void props.bridge.unmount(currentMount.mountID).catch(() => undefined)
  })

  // The first mount is initiated by the user's Manage click that created this view; retry re-issues it explicitly.
  open()

  const handleLoad = () => {
    const active = currentMount

    if (!active || !active.entryUrl) return

    const rejected = () => {
      if (!disposed && currentMount === active) fail(language.t("settings.webPanel.management.portHandoffRejected"))
    }

    void props.bridge
      .handoffPort(active.mountID, active.epoch)
      .then((res) => {
        if (!res.granted) rejected()
      })
      .catch(rejected)
  }

  const handleError = () => {
    fail(language.t("settings.webPanel.management.loadFailed"))
  }

  return (
    <div class="flex flex-col gap-2" data-slot="web-panel-management">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-13-medium text-text-strong">{language.t("settings.webPanel.management.title")}</span>
        <Button size="small" variant="ghost" onClick={() => props.onClose()}>
          {language.t("settings.webPanel.management.close")}
        </Button>
      </div>
      <Show when={view.error}>
        {(message) => (
          <div class="flex flex-wrap items-center gap-2">
            <span role="alert" class="text-12-regular text-text-danger-base">
              {message()}
            </span>
            <Button size="small" variant="outline" onClick={() => open()}>
              {language.t("settings.webPanel.management.retry")}
            </Button>
          </div>
        )}
      </Show>
      <Show
        when={view.mount?.entryUrl}
        fallback={
          <Show when={!view.error}>
            <div class="p-4 text-13-regular text-text-weak">{language.t("settings.webPanel.management.loading")}</div>
          </Show>
        }
      >
        {(url) => (
          <iframe
            ref={(el) => {
              iframeEl = el
            }}
            src={url()}
            title={view.mount?.title ?? props.title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            class="block h-96 min-h-0 w-full border-0 bg-transparent"
            onLoad={handleLoad}
            onError={handleError}
          />
        )}
      </Show>
    </div>
  )
}
