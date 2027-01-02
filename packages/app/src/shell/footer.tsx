import { Popover } from "@kobalte/core/popover"
import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  Show,
  useContext,
  type JSX,
  type ParentProps,
} from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { Tooltip } from "@omnixa/ui/tooltip"
import { getFilename } from "@omnixa/util/path"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, serverName, useServers } from "@/runtime/server/registry"
import { useLanguage } from "@/runtime/i18n/language"
import { useLayout } from "./state/layout"
import { useTabs } from "./tabs/tabs"
import { resolveNewSessionProject } from "./layout/helpers"
import { showToast } from "./notifications/toast"
import "./footer.css"

const context = createContext<{
  navigation: () => HTMLElement | undefined
  actions: () => HTMLElement | undefined
  environmentRenderers: () => readonly (() => JSX.Element)[]
  environmentOpen: () => boolean
  setNavigation: (element: HTMLElement | undefined) => void
  setActions: (element: HTMLElement | undefined) => void
  setEnvironmentHost: (host: symbol) => () => void
  attachEnvironment: (host: symbol, render: () => JSX.Element) => () => void
  setEnvironmentOpen: (open: boolean) => void
}>()

export function ShellFooterProvider(props: ParentProps) {
  const [mounts, setMounts] = createStore<{
    navigation?: HTMLElement
    actions?: HTMLElement
    environmentOpen: boolean
  }>({ environmentOpen: false })

  const [activeHost, setActiveHost] = createSignal<symbol | undefined>(undefined)
  const [renderers, setRenderers] = createSignal<readonly { host: symbol; render: () => JSX.Element }[]>([])

  const setEnvironmentHost = (host: symbol) => {
    setActiveHost(host)

    return () => setActiveHost((current) => (current === host ? undefined : current))
  }

  const attachEnvironment = (host: symbol, render: () => JSX.Element) => {
    const entry = { host, render }
    setRenderers((list) => [...list, entry])

    return () => setRenderers((list) => list.filter((item) => item !== entry))
  }

  const environmentRenderers = createMemo(() => {
    const current = activeHost()

    if (!current) return []

    return renderers().flatMap((item) => (item.host === current ? [item.render] : []))
  })

  return (
    <context.Provider
      value={{
        navigation: () => mounts.navigation,
        actions: () => mounts.actions,
        environmentRenderers,
        environmentOpen: () => mounts.environmentOpen,
        setNavigation: (element) => setMounts("navigation", element),
        setActions: (element) => setMounts("actions", element),
        setEnvironmentHost,
        attachEnvironment,
        setEnvironmentOpen: (open) => setMounts("environmentOpen", open),
      }}
    >
      {props.children}
    </context.Provider>
  )
}

export const useShellFooter = () => useContext(context)

export function ShellFooter() {
  const mounts = useShellFooter()!
  const layout = useLayout()
  const tabs = useTabs()
  const global = useGlobal()
  const servers = useServers()
  const language = useLanguage()
  const [state, setState] = createStore({ copied: false })

  createEffect(
    on(
      () => {
        const route = layout.route()

        if (route.type === "session") return `session:${route.server}:${route.sessionId}`

        if (route.type === "draft") return `draft:${route.draftID}`

        return route.type
      },
      () => mounts.setEnvironmentOpen(false),
      { defer: true },
    ),
  )

  const draft = createMemo(() => {
    const route = layout.route()

    return route.type === "draft"
      ? tabs.store.find((tab) => tab.type === "draft" && tab.draftID === route.draftID)
      : undefined
  })

  const connection = createMemo(() => {
    const route = layout.route()
    const tab = draft()

    const key =
      route.type === "session" ? route.server : tab?.type === "draft" ? tab.server : layout.home.selection().server

    return (
      (route.type === "session" || tab ? global.servers.list() : servers.visible).find(
        (conn) => ServerConnection.key(conn) === key,
      ) ?? (route.type === "session" || tab ? undefined : servers.visible[0])
    )
  })

  const controller = createMemo(() => {
    const conn = connection()

    return conn ? global.serverCtx(ServerConnection.key(conn)) : undefined
  })

  const location = createMemo(() => {
    const route = layout.route()
    const tab = draft()
    const ctx = controller()

    if (route.type === "session") return ctx?.data.session.get(route.sessionId)?.location

    if (tab?.type === "draft") return { directory: tab.directory }
    const selected = layout.home.selection().directory

    if (route.type === "mode" && route.mode === "custom") return selected ? { directory: selected } : undefined
    const project = resolveNewSessionProject(ctx?.projects.list() ?? [], selected, ctx?.projects.last())

    return project ? { directory: project.worktree } : undefined
  })

  const isSession = () => layout.route().type === "session"

  const positionLabel = () =>
    language.t(
      isSession()
        ? "shell.footer.sessionLocation"
        : draft()
          ? "shell.footer.draftLocation"
          : "shell.footer.newLocation",
    )

  const status = () => controller()?.sdk.connection.status() ?? "disconnected"
  const connectionLabel = () => language.t(`shell.footer.${status()}`)

  const serverLabel = () => {
    const conn = connection()

    return conn ? serverName(conn) : language.t("shell.footer.noServer")
  }

  const branch = () => {
    const ref = location()

    return ref ? controller()?.data.location.vcs.info(ref)?.branch.current : undefined
  }

  return (
    <footer class="shell-footer [app-region:no-drag]" aria-label={language.t("shell.footer.label")}>
      <Tooltip value={language.t(layout.navigation.opened() ? "mode.navigation.collapse" : "mode.navigation.expand")}>
        <Button
          type="button"
          variant="ghost-muted"
          size="small"
          class="shell-footer-toggle"
          aria-label={language.t(layout.navigation.opened() ? "mode.navigation.collapse" : "mode.navigation.expand")}
          aria-expanded={layout.navigation.opened()}
          aria-controls="global-mode-navigation"
          onClick={() => layout.navigation.toggle()}
        >
          <Icon name={layout.mobile() ? "sidebar" : layout.navigation.opened() ? "chevron-left" : "chevron-right"} />
        </Button>
      </Tooltip>
      <div class="shell-footer-environment">
        <Popover
          placement="top-start"
          gutter={8}
          overflowPadding={8}
          open={mounts.environmentOpen()}
          onOpenChange={(open) => {
            if (open) setState("copied", false)
            mounts.setEnvironmentOpen(open)
          }}
        >
          <Popover.Trigger
            as={Button}
            type="button"
            variant="ghost-muted"
            size="small"
            class="shell-footer-location"
            aria-label={layout.mobile() ? positionLabel() : undefined}
            aria-description={layout.mobile() ? connectionLabel() : undefined}
            title={layout.mobile() ? positionLabel() : `${serverLabel()} · ${connectionLabel()}`}
            disabled={!layout.mobile() && !isSession() && !location()}
          >
            <span class="shell-footer-location-icon" aria-hidden="true">
              <Icon
                name={
                  status() === "disconnected"
                    ? "circle-exclamation"
                    : status() !== "connected"
                      ? "refresh"
                      : location()
                        ? "folder"
                        : "server"
                }
              />
              <span class="shell-footer-status" data-state={status()} />
            </span>
            <span class="shell-footer-status shell-footer-status-inline" data-state={status()} aria-hidden="true" />
            <span class="shell-footer-position">{positionLabel()}</span>
            <span class="shell-footer-project">
              {location() ? getFilename(location()!.directory) : language.t("shell.footer.noLocation")}
            </span>
            <Show when={branch()}>
              {(name) => (
                <span class="shell-footer-branch">
                  <Icon name="branch" size="small" />
                  <span>{name()}</span>
                </span>
              )}
            </Show>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              data-prevent-autofocus
              data-component="popover-content"
              class="shell-footer-environment-popover z-50 outline-none"
              aria-label={positionLabel()}
              onOpenAutoFocus={(event) => {
                // Move focus inside immediately, before the default autofocus picks the first control.
                if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true })
              }}
            >
              <div data-slot="popover-header">
                <Popover.Title data-slot="popover-title">{positionLabel()}</Popover.Title>
              </div>
              <div data-slot="popover-body" class="shell-footer-location-detail">
                <div class="shell-footer-detail-connection">
                  <span class="shell-footer-status" data-state={status()} aria-hidden="true" />
                  <span>
                    {serverLabel()} · {connectionLabel()}
                  </span>
                </div>
                <Show when={location()} fallback={<span>{language.t("shell.footer.noLocation")}</span>}>
                  {(ref) => <code>{ref().directory}</code>}
                </Show>
                <Show when={branch()}>
                  {(name) => (
                    <span class="shell-footer-detail-branch">
                      <Icon name="branch" size="small" />
                      {name()}
                    </span>
                  )}
                </Show>
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  disabled={!location()}
                  onClick={() => {
                    const directory = location()?.directory

                    if (!directory) return
                    void navigator.clipboard.writeText(directory).then(
                      () => setState("copied", true),
                      () => showToast({ description: language.t("shell.footer.copyFailed") }),
                    )
                  }}
                >
                  {language.t(state.copied ? "shell.footer.copied" : "shell.footer.copyPath")}
                </Button>
                <Show when={isSession() && mounts.environmentRenderers().length > 0}>
                  <div class="shell-footer-environment-slot">
                    <For each={mounts.environmentRenderers()}>{(render) => render()}</For>
                  </div>
                </Show>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover>
      </div>
      <div ref={mounts.setNavigation} class="shell-footer-navigation" />
      <div ref={mounts.setActions} class="shell-footer-actions" />
    </footer>
  )
}
