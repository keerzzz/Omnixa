import {
  batch,
  createComputed,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  Suspense,
  getOwner,
  on,
  onCleanup,
  runWithOwner,
  untrack,
  type Accessor,
} from "solid-js"
import { createStore, produce, type Store } from "solid-js/store"
import { createTabComposerState } from "@/composer/persistence"
import { createComposerEditorActions } from "@/composer/editor/actions"
import { Schema } from "effect"
import { isNotFoundError } from "@omnixa/client/promise"
import { AgentAsset } from "@omnixa/schema/agent-asset"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { MCPAsset } from "@omnixa/schema/mcp-asset"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { useDialog } from "@omnixa/ui/context/dialog"
import { base64Encode } from "@omnixa/util/encode"
import {
  Panel,
  type Layout,
  type MountedSession,
  type OpenOptions,
  type PanelSidebar,
  type PanelState,
  type ServerRef,
  type SessionRef,
  type Sessions,
  type SessionScreen,
  type Storage,
  type StorageScope,
  type StoreFrom,
  type StoreOptions,
} from "@omnixa/gui-extensions/sdk"
import { usePlatform } from "@/runtime/platform/platform"
import { same } from "@/runtime/persistence/equality"
import { Persist, persisted, removePersisted } from "@/runtime/persistence/storage"
import { useGlobal, type ServerCtx } from "@/runtime/server/runtime"
import { ServerConnection, serverName, useServers } from "@/runtime/server/registry"
import { useDirectoryPicker } from "@/workspaces/selection/picker"
import { SessionRouteKey, SessionStateKey, type ServerScope } from "@/runtime/server/scope"
import { findSessionTab, tabKey, useTabs } from "@/shell/tabs/tabs"
import { useCurrentRoute, useLayout } from "@/shell/state/layout"
import { useRelatedSessionRoute } from "@/shell/routes/session"
import { terminalFontFamily, useSettings } from "@/settings/model"
import { useSettingsSurface } from "@/settings/surface"
import { formatKeybindParts, useCommand } from "@/shell/commands/command"
import { createMediaQuery } from "@solid-primitives/media"
import { useIsRouting, useLocation, useNavigate } from "@solidjs/router"
import { useLanguage } from "@/runtime/i18n/language"
import { createEmbeds } from "./embeds"
import { useExtensionHost, type HostApiFactories } from "./host"
import { createLocatedWrites } from "./located"
import type { Region } from "./panels"
import { deferredHandle, globalStoreTarget, persistedHandle, storeImports, storeName } from "./stores"
import {
  stageComposeDraft,
  stageComposeDraftFromProfile,
  stageNewComposeDraftFromSnapshot,
} from "@/home/custom/handoff"
import { initialComposeDraft } from "@/home/custom/draft"
import { ModeRoute } from "@/shell/routes/mode"

type Attached = {
  sessions: Accessor<readonly SessionRef[]>
  openSession: Sessions["open"]
  draft: Sessions["draft"]
  compose: Sessions["compose"]
  insertText: Sessions["insertText"]
  content: Sessions["content"]
  current: Accessor<MountedSession | undefined>
  screen: Accessor<SessionScreen | undefined>
  scope: (server: string) => ServerScope
  /** Records a session-scoped store so layout pruning drops it with the session. */
  scoped: (name: string) => void
  layout: Omit<Layout, "narrow" | "settings" | "project" | "stored"> & {
    stored(extension: string, session: SessionRef): readonly string[]
  }
  settings: (page?: string) => void
  project: (server: string, title: string) => void
  font: Accessor<string>
  routing: Accessor<boolean>
  path: Accessor<string>
  keybind: (command: string) => readonly string[]
  matches: (command: string, event: KeyboardEvent) => boolean
  servers: Accessor<readonly string[]>
  server: (id: string) => ServerRef | undefined
}

/**
 * HostApis the host owns. Session and layout attach once the app interface mounts; until then their reads return
 * their documented defaults and their writes wait, then apply in call order.
 */
export function createHostApis() {
  const platform = usePlatform()
  const dialog = useDialog()
  const language = useLanguage()
  // The session screen's breakpoint, negated, so no fractional width is both narrow and desktop.
  const desktop = createMediaQuery("(min-width: 768px)")
  const narrow = () => !desktop()
  const [attached, setAttached] = createSignal<Attached>()
  const removed = new Set<(value: { server: string; directory: string }) => void>()
  const memory = new Map<string, ReturnType<Storage["memory"]>>()
  const current = () => attached()
  // Writes made while the app interface is not mounted, in call order.
  const early: ((value: Attached) => void)[] = []
  // Removals of a session's store wait for its location, as layout writes do.
  const located = createLocatedWrites()

  // Runs a write now when the interface is mounted and nothing waits before it; otherwise once it mounts.
  const write = (run: (value: Attached) => void) => {
    const value = untrack(attached)

    if (value && early.length === 0) return run(value)
    early.push(run)
  }

  // Promise.try runs each write synchronously and isolates a throw, such as an unlisted server, from the later ones.
  const flush = () => {
    const value = untrack(attached)

    if (!value) return
    batch(() =>
      early
        .splice(0)
        .forEach(
          (run) => void Promise.try(() => run(value)).catch((cause: unknown) => console.error("[extension]", cause)),
        ),
    )
  }

  const embeds = createEmbeds({
    bridge: platform.extensions,
    zoom: () => platform.webviewZoom?.() ?? 1,
    dialog: () => !!dialog.active,
  })

  // A server or session store's key needs the server's scope, which the mounted interface provides.
  const target = (
    extension: string,
    key: string,
    scope: Exclude<StorageScope, "global">,
    from: StoreFrom | readonly StoreFrom[] | undefined,
    connected: Attached,
  ) => {
    const name = storeName(extension, key)

    if ("session" in scope) {
      const location = scope.session.location

      if (!location) throw new Error("Session storage requires a session location")
      connected.scoped(name)
      const server = connected.scope(scope.session.server.id)
      const directory = base64Encode(location.directory)
      const session = SessionStateKey.from(server, SessionRouteKey.fromRoute(directory, scope.session.id))

      return {
        ...Persist.serverSession(server, directory, scope.session.id, name),
        copyFrom: storeImports(from, session),
      }
    }

    const copyFrom = storeImports(from)

    if (!scope.directory) return { ...Persist.serverGlobal(connected.scope(scope.server), name), copyFrom }

    return { ...Persist.serverWorkspace(connected.scope(scope.server), base64Encode(scope.directory), name), copyFrom }
  }

  const apis: HostApiFactories = {
    storage: (extension, owner) => ({
      store<S extends Schema.ConstraintCodec<object, unknown>>(key: string, options: StoreOptions<S>) {
        const open = (at: Parameters<typeof persisted>[0]) => {
          const pair = persisted(at, options.schema, options.initial, platform)

          return persistedHandle({ store: pair[0], set: pair[1], init: pair[3].promise, flush: pair[4] })
        }

        const scope = options.scope

        // Persistence owns effects and resources; code after an await in setup has no owner.
        return runWithOwner(getOwner() ?? owner, () => {
          if (!scope || scope === "global") return open(globalStoreTarget(extension, key, options.from))

          const scoped = (connected: Attached | undefined) =>
            connected && open(target(extension, key, scope, options.from, connected))

          // A server store opens once the interface mounts. A session store also waits for the session's location, and
          // opens again in a new directory; the store a run opened disposes with the next run.
          if (!("session" in scope)) return deferredHandle(createMemo(on(attached, scoped)))

          const directory = createMemo(() => scope.session.location?.directory)

          return deferredHandle(
            createMemo(
              on([attached, directory], ([connected, value]) => (value === undefined ? undefined : scoped(connected))),
            ),
          )
        })!
      },
      memory<T extends object>(key: string, options: { readonly initial: T }) {
        const name = `${extension}.${key}`
        const existing = memory.get(name)

        if (existing) {
          // SAFETY: a memory key is one extension's store, which that extension always opens with the same shape.
          return existing as readonly [Store<T>, (mutation: (draft: T) => void) => void]
        }

        const [store, setStore] = createStore(options.initial)
        const value = [store, (mutation: (draft: T) => void) => setStore(produce(mutation))] as const

        memory.set(name, value)

        return value
      },
      remove(key, options) {
        const scope = options?.scope

        if (!scope || scope === "global")
          return removePersisted(globalStoreTarget(extension, key, options?.from), platform)

        const run = (connected: Attached) =>
          removePersisted(target(extension, key, scope, options?.from, connected), platform)

        // A session's store is found through its location: the removal waits for it, as layout writes do.
        write((connected) =>
          "session" in scope && !scope.session.location
            ? located.hold(scope.session, () => write(run))
            : run(connected),
        )
      },
    }),
    system: () => ({
      copy: (text) => platform.writeClipboardText?.(text) ?? navigator.clipboard.writeText(text),
      async save(file) {
        if (platform.saveFile) return platform.saveFile({ defaultPath: file.name }, file.content)
        const url = URL.createObjectURL(new Blob([file.content], { type: "application/octet-stream" }))
        const link = document.createElement("a")
        link.href = url
        link.download = file.name
        link.click()
        URL.revokeObjectURL(url)

        return true
      },
      openExternal(url) {
        if (platform.openLocalFile && URL.canParse(url) && new URL(url).protocol === "file:")
          return platform.openLocalFile(url)
        platform.openExternal(url)
      },
    }),
    desktop: () =>
      platform.platform === "desktop"
        ? {
            os: platform.os ?? "linux",
            window: platform.windowID,
            zoom: () => platform.webviewZoom?.() ?? 1,
            launch: (path, app) => platform.openPath?.(path, app) ?? Promise.resolve(),
            reveal: (path) => platform.revealPath?.(path) ?? Promise.resolve(false),
            installed: (app) => platform.checkAppExists?.(app) ?? Promise.resolve(false),
            forceFocus: (enabled) => platform.setForceFocus?.(enabled) ?? Promise.resolve(),
          }
        : undefined,
    build: () => {
      const channel = import.meta.env.VITE_OMNIXA_CHANNEL
      return {
        version: platform.version ?? "",
        channel:
          channel === "local" || channel === "dev" || channel === "beta" || channel === "prod" ? channel : "local",
        platform: platform.platform,
        packaged: platform.extensions?.packaged ?? false,
      }
    },
    locale: () => ({
      locale: language.intl,
      direction: language.direction,
      setDirection: language.setDirection,
    }),
    // Before the interface mounts, the default mono font.
    appearance: () => ({ font: () => current()?.font() ?? terminalFontFamily(undefined) }),
    router: () => ({
      routing: () => current()?.routing() ?? false,
      path: () => current()?.path() ?? "",
    }),
    keybinds: () => ({
      keybind: (command) => current()?.keybind(command) ?? [],
      keys: (bind) => formatKeybindParts(bind, language.t),
      matches: (command, event) => current()?.matches(command, event) ?? false,
    }),
    servers: () => ({
      list: () => current()?.servers() ?? [],
      get: (id) => current()?.server(id),
    }),
    workspaces: (_extension, _owner, _context, register) => ({
      on(_event, handler) {
        removed.add(handler)

        return register(() => {
          removed.delete(handler)
        })
      },
    }),
    sessions: (_extension, _owner, context) => ({
      list: () => current()?.sessions() ?? [],
      current: () => current()?.current(),
      openTask: (input) => context.links.open({ href: "", session: input.source, task: input.target }),
      openCommunication: (input) =>
        context.links.open({ href: "", session: input.source, communication: input.target }),
      target: (input) => ({
        key: `${input.server.id}\n${input.sessionID}`,
        id: input.sessionID,
        server: input.server,
        get location() {
          return current()?.server(input.server.id)?.data.session.get(input.sessionID)?.location
        },
      }),
      content: (input) => current()?.content(input),
      open: (input) => write((value) => value.openSession(input)),
      draft: (input) => current()?.draft(input) ?? Promise.reject(new Error(language.t("common.requestFailed"))),
      compose: (input) => current()?.compose(input) ?? Promise.reject(new Error(language.t("common.requestFailed"))),
      insertText: (input) =>
        current()?.insertText(input) ?? Promise.reject(new Error(language.t("common.requestFailed"))),
    }),
    screen: () => ({
      current: () => {
        const attached = current()

        return attached?.current() ? attached.screen() : undefined
      },
    }),
    // Before the interface mounts, reads return what an empty layout holds and writes wait for it.
    layout: (extension) => ({
      narrow,
      ready: () => current()?.layout.ready() ?? false,
      open: (key, session, options) => write((value) => value.layout.open(key, session, options)),
      close: (key, session) => write((value) => value.layout.close(key, session)),
      toggle: (key, session) => write((value) => value.layout.toggle(key, session)),
      state: (key, session) => current()?.layout.state(key, session) ?? "closed",
      stored: (session) => current()?.layout.stored(extension, session) ?? [],
      side: {
        opened: (session) => current()?.layout.side.opened(session) ?? false,
        toggle: (session) => write((value) => value.layout.side.toggle(session)),
      },
      sidebar: { opened: () => current()?.layout.sidebar.opened() ?? true },
      dock: {
        opened: (session) => current()?.layout.dock.opened(session) ?? false,
        placement: () => current()?.layout.dock.placement() ?? "side",
      },
      scroll: {
        get: (session, key) => current()?.layout.scroll.get(session, key),
        set: (session, key, value) => write((connected) => connected.layout.scroll.set(session, key, value)),
      },
      settings: (page) => write((value) => value.settings(page)),
      project: (server, title) => write((value) => value.project(server, title)),
    }),
    embeds: () => embeds,
  }

  return {
    apis,
    /**
     * Runs `run` now while the app interface is mounted and no write waits; otherwise after the interface's first
     * render, behind the writes made before it. The returned function cancels a run that still waits.
     */
    whenMounted(run: () => void) {
      const state = { cancelled: false }

      write(() => {
        if (!state.cancelled) run()
      })

      return () => {
        state.cancelled = true
      }
    },
    attach(value: Attached) {
      setAttached(() => value)
      // After the interface's first render, so the waiting writes find its layout, in call order.
      queueMicrotask(flush)

      return () => {
        if (attached() === value) setAttached(undefined)
      }
    },
    workspaceRemoved(value: { server: string; directory: string }) {
      removed.forEach((handler) => handler(value))
    },
    async insertSessionText(target: {
      readonly serverID: string
      readonly serverAttempt: number
      readonly locationDirectory: string
      readonly sessionID?: string
      readonly text: string
    }) {
      const value = current()
      if (!value || !target.sessionID) return false
      const srv = value.server(target.serverID)
      if (!srv || srv.attempt !== target.serverAttempt) return false
      const info = srv.data.session.get(target.sessionID)
      if (!info?.location || info.location.directory !== target.locationDirectory) return false
      await value.insertText({
        target: {
          key: `${srv.id}\n${target.sessionID}`,
          id: target.sessionID,
          server: srv,
          location: info.location,
        },
        text: target.text,
      })
      return true
    },
  }
}

export type HostApis = ReturnType<typeof createHostApis>

export { ExtensionAttachmentProvider, useExtensionAttachment } from "./attachment"

/** Builds the session and layout attachment before readiness; its `attach` connects HostApis as the routes render. */
export function createExtensionAttachment(apis: HostApis) {
  const platform = usePlatform()
  const global = useGlobal()
  const tabs = useTabs()
  const openSessionRoute = useRelatedSessionRoute()
  const layout = useLayout()
  const route = useCurrentRoute()
  const settings = useSettings()
  const surface = useSettingsSurface()
  const host = useExtensionHost()
  const command = useCommand()
  const language = useLanguage()
  const location = useLocation()
  const navigate = useNavigate()
  const desktop = createMediaQuery("(min-width: 768px)")
  const narrow = () => !desktop()

  const TargetContent = lazy(async () => {
    const { SessionTargetContent } = await import("@/session/content")

    return { default: SessionTargetContent }
  })

  // The mounted session screen, from its first render, and its object for the session it routes once it has mounted;
  // one screen is mounted at a time.
  const [screen, setScreen] = createSignal<SessionScreen>()
  const [routedView, setRoutedView] = createSignal<Accessor<MountedSession>>()
  const refs = new Map<string, SessionRef>()

  const connection = (id: string) => global.servers.list().find((item) => ServerConnection.key(item) === id)
  const servers = useServers()

  // One ref per server id. A restarted server (e.g. an updated WSL server) gets a new controller under the same id,
  // so the ref follows the live controller instead of the one it was created with.
  const owner = getOwner()
  const serverRefs = new Map<string, ServerRef>()
  const connectionLifetimes = new Map<string, Accessor<AbortController>>()

  const connectionLifetime = (target: ServerRef) => {
    const existing = connectionLifetimes.get(target.id)
    if (existing) return existing()
    // Start observing only for an action. Listing ServerRefs must not start every server controller.
    const lifetime = runWithOwner(owner, () =>
      createMemo(
        on(
          () => [target.client, target.data, target.connected, target.compatible, target.attempt],
          () => {
            const controller = new AbortController()
            onCleanup(() => controller.abort())
            return controller
          },
        ),
      ),
    )!
    connectionLifetimes.set(target.id, lifetime)
    return lifetime()
  }

  const server = (id: string): ServerRef | undefined => {
    const conn = connection(id)

    if (!conn) return
    const existing = serverRefs.get(id)

    if (existing) return existing
    const key = ServerConnection.Key.make(id)
    // The controller starts on first use, not when the ref is made: reading `builtin` to find a server must not
    // connect to every listed server, such as one the runtime holds back because it rejects its credentials.
    let started: Accessor<ServerCtx> | undefined

    const live = () => {
      started ??= runWithOwner(owner, () =>
        createMemo<ServerCtx>(
          (previous) => global.serverCtx(key) ?? previous,
          global.ensureServerCtx(connection(id) ?? conn),
        ),
      )!

      return started()
    }

    // What the app's server list already says, without a controller.
    const listed = () => connection(id) ?? live().sdk.server

    const ref: ServerRef = {
      id,
      get name() {
        return serverName(listed()) || id
      },
      get url() {
        return live().sdk.url
      },
      get password() {
        return live().sdk.server.http.password
      },
      get client() {
        return live().sdk.api
      },
      get data() {
        return live().data
      },
      get local() {
        return ServerConnection.local(listed())
      },
      get builtin() {
        return ServerConnection.builtin(listed())
      },
      get compatible() {
        return !global.servers.health[key]?.incompatible
      },
      get connected() {
        return live().sdk.connection.status() === "connected"
      },
      get attempt() {
        return live().sdk.connection.attempt()
      },
    }

    serverRefs.set(id, ref)

    return ref
  }

  const sessions = createMemo(() => {
    const owned = new Set(tabs.store.filter((tab) => tab.type === "session").map(tabKey))
    Array.from(refs).forEach(([key, ref]) => {
      if (!owned.has(ref.tab)) refs.delete(key)
    })
    tabs.store.forEach((tab) => {
      if (tab.type !== "session") return
      const target = server(tab.server)

      if (!target) return
      Array.from(new Set([tab.sessionId, tab.routeSessionId ?? tab.sessionId])).forEach((id) => {
        const key = `${tab.server}\n${id}`

        if (refs.has(key)) return
        refs.set(key, {
          key,
          id,
          tab: tabKey(tab),
          server: target,
          get pending() {
            return target.data.session.creating(id)
          },
          get location() {
            return target.data.session.get(id)?.location
          },
        })
      })
    })

    return Array.from(refs.values())
  })

  const routed = createMemo(() => {
    const value = route()

    return value.type === "session" ? `${value.server}\n${value.sessionId}` : undefined
  })

  const current = createMemo(() => {
    const key = routed()
    const view = routedView()?.()

    return key && view?.key === key ? view : undefined
  })

  const scope = (id: string) => {
    const conn = connection(id)

    if (!conn) throw new Error(`Server ${id} is unavailable`)

    return global.ensureServerCtx(conn).sdk.scope
  }

  // The registry's scope is pure: an unlisted server's sessions (e.g. a stopped WSL server, whose tabs stay open) keep
  // their key, and no server controller starts for it.
  const stateKey = (session: SessionRef) => {
    const location = session.location

    if (!location) return

    return SessionStateKey.from(
      servers.scope(ServerConnection.Key.make(session.server.id)),
      SessionRouteKey.fromRoute(base64Encode(location.directory), session.id),
    )
  }

  // Each session's layout key, kept while its location is unknown (e.g. after the server re-authenticates).
  const stateKeys = createMemo<ReadonlyMap<string, string>>(
    (previous) =>
      new Map(
        sessions().flatMap((session) => {
          const value = stateKey(session) ?? previous.get(session.key)

          return value ? [[session.key, value] as const] : []
        }),
      ),
    new Map(),
  )

  // The strip is stored per directory, so a session that moves copies its strip to its new key: its tabs look the same
  // before and after the move. Synchronous, so no region renders the new key before the copy lands. A layout write
  // before desktop layout storage loads would stop it loading, so `lastKeys` keeps each session's first key until then.
  const lastKeys = new Map<string, string>()
  createComputed(() => {
    const next = stateKeys()
    Array.from(lastKeys.keys()).forEach((key) => {
      if (!next.has(key)) lastKeys.delete(key)
    })
    next.forEach((to, key) => {
      if (!lastKeys.has(key)) lastKeys.set(key, to)
    })

    if (!layout.ready()) return
    next.forEach((to, key) => {
      const from = lastKeys.get(key)

      if (!from || from === to) return
      layout.panel.copy(from, to)
      lastKeys.set(key, to)
    })
  })

  const shellTab = (session: SessionRef) =>
    findSessionTab(tabs.store, ServerConnection.Key.make(session.server.id), session.id)

  const sideOpened = (session: SessionRef) => !!tabs.region(shellTab(session), "side")
  const dockOpened = (session: SessionRef) => !!tabs.region(shellTab(session), "dock")
  const setDock = (session: SessionRef, opened: boolean) => tabs.setRegion(shellTab(session), "dock", opened)

  // A token per session whose side region is open, new each time the region opens.
  const sideVisits = createMemo<ReadonlyMap<string, object>>(
    (previous) =>
      new Map(
        sessions().flatMap((session) =>
          sideOpened(session) ? [[session.key, previous.get(session.key) ?? {}] as const] : [],
        ),
      ),
    new Map(),
  )

  // The panel whose toggle opened a side region, by the region's token. However the region closes, it reopens with
  // a new token, so a region reopened any other way belongs to the user.
  const openedFor = new WeakMap<object, string>()

  const mountedSession = (session: SessionRef) => {
    const view = current()

    return view?.key === session.key ? view : undefined
  }

  // Counts routing visits: each change of the routed session, including to none (e.g. Home), starts the next one.
  const visit = createMemo(on(routed, (_key, _previous, count: number = 0) => count + 1))

  // The narrow-screen view belongs to the routed, mounted session for one visit, and reads as the conversation once
  // another visit starts. A view selected for a session that is not routed (e.g. a file link that opens Files on
  // another session) belongs to the next visit, which the navigation that follows starts. The dock's view follows
  // the dock's own per-session state instead.
  const [mobile, setMobile] = createStore<{ session: string | undefined; view: string; visit: number }>({
    session: undefined,
    view: "session",
    visit: 0,
  })

  const mobileView = createMemo(() =>
    mobile.session === current()?.key && mobile.visit === visit() ? mobile.view : "session",
  )

  const selectMobile = (session: SessionRef, view: string) =>
    setMobile({ session: session.key, view, visit: session.key === routed() ? visit() : visit() + 1 })

  // The side tabs a mounted session lists right now, plus `adding` as if it were stored; unmounted sessions have none.
  const listed = (
    session: SessionRef,
    value: string,
    adding?: string,
    providers = host.items(Panel).filter((item) => item.value.region === "side"),
  ) => {
    const view = mountedSession(session)
    const currentScreen = screen()

    if (!view || !currentScreen) return []
    const all = layout.panel.state(value).all
    const stored = adding && !all.includes(adding) ? [...all, adding] : all

    return untrack(() =>
      providers.flatMap((item) => {
        const prefix = `${item.extension}:`

        const open =
          item.value.region === "dock"
            ? []
            : stored.flatMap((key) => (key.startsWith(prefix) ? [key.slice(prefix.length)] : []))

        return item.value
          .list({
            get session() {
              return mountedSession(session) ?? view
            },
            screen: currentScreen,
            open,
          })
          .map((tab) => ({ key: `${prefix}${tab.id}`, tab, provider: item }))
      }),
    )
  }

  // A single provider owns its extension's keys; multiple providers require actual list membership.
  const provider = (key: string, session: SessionRef) => {
    const extension = key.slice(0, key.indexOf(":"))
    const matches = host.items(Panel).filter((item) => item.extension === extension)

    if (matches.length < 2) return matches[0]

    const value = stateKey(session)
    const known = value ? listed(session, value, key, matches).filter((entry) => entry.key === key) : []

    if (known.length === 1) return known[0]?.provider

    return null
  }

  // Writes made before a session's location is known wait for it rather than being dropped.
  const located = createLocatedWrites()

  const open = (key: string, session: SessionRef, options?: OpenOptions) => {
    const item = provider(key, session)

    if (item?.value.region === "dock") return setDock(session, true)
    const value = stateKey(session)

    if (!value) return located.hold(session, () => open(key, session, options))

    if (item === null) return

    const placement = options?.tab ?? "open"

    // An append adds the tab quietly: no selection, no region change, no preview replacement.
    if (placement === "append") return layout.panel.append(value, key)

    // Lists the opened tab too, so its own fields apply before it is stored. The next preview replaces a transient tab.
    const known = listed(session, value, key)
    const transient = new Set(known.flatMap((entry) => (entry.tab.transient ? [entry.key] : [])))
    const first = known.some((entry) => entry.key === key && entry.tab.first)

    // A select keeps ordinary previews. A selected launcher gives its place to the opened module,
    // including Browser tabs whose selection arrives later from the desktop.
    if (placement === "select")
      return batch(() => {
        tabs.setRegion(shellTab(session), "side", true)
        const active = layout.panel.state(value).active

        if (active && transient.has(active) && !transient.has(key))
          return layout.panel.open(value, key, transient, first)

        layout.panel.append(value, key)
        layout.panel.focus(value, key)
      })
    batch(() => {
      if (narrow() && !options?.background) {
        setDock(session, false)

        if (item?.value.mobile) selectMobile(session, `${item.extension}:${item.value.id}`)

        // A tab its panel does not list, or a transient one, stays unstored: the open only selects the panel's view.
        if (mountedSession(session) && !known.some((entry) => entry.key === key && !entry.tab.transient)) return
      }

      // A background open keeps the narrow-screen view, but its tab still shows once the window is wide.
      if (!narrow() || options?.background) tabs.setRegion(shellTab(session), "side", true)

      // Pinned tabs consume a selected launcher without becoming stored tabs themselves.
      if (known.some((entry) => entry.key === key && entry.tab.pinned)) {
        const active = layout.panel.state(value).active

        if (active && active !== key && transient.has(active)) layout.panel.close(value, active)

        return layout.panel.focus(value, key)
      }

      if (placement === "preview") return layout.panel.preview(value, key, transient)
      layout.panel.open(value, key, transient, first)
    })
  }

  const close = (key: string, session: SessionRef) => {
    const item = provider(key, session)

    if (item?.value.region === "dock") return setDock(session, false)
    const value = stateKey(session)

    if (!value) return located.hold(session, () => close(key, session))

    if (item === null) return

    const tab = listed(session, value).find((entry) => entry.key === key)?.tab
    layout.panel.close(value, key)
    const view = mountedSession(session)
    const currentScreen = screen()

    if (view && tab && currentScreen) item?.value.close?.({ tab, session: view, screen: currentScreen })
  }

  // The routed session's side region, which knows the fallback selection the stored state lacks.
  const [region, setRegion] = createSignal<Region>()
  // The session screen's inner sidebar preference, which its side panels share.
  const [sidebar, setSidebar] = createSignal<PanelSidebar>()

  const opened = createMemo(
    () => Array.from(new Set((region()?.entries() ?? []).flatMap((entry) => entry.tab.file ?? []))),
    [],
    { equals: same },
  )

  const state = (key: string, session: SessionRef): PanelState => {
    const item = provider(key, session)

    if (item?.value.region === "dock") return dockOpened(session) ? "visible" : "closed"

    if (item === null) return "closed"

    const value = stateKey(session)

    if (!value) return "closed"
    const panel = layout.panel.state(value)
    const active = mountedSession(session) ? (region()?.active() ?? panel.active) : panel.active

    if (active !== key) return panel.all.includes(key) ? "open" : "closed"

    return sideOpened(session) ? "visible" : "active"
  }

  // Open-project requests wait until their server is listed (e.g. an SSH server that just connected).
  const picker = useDirectoryPicker()
  const [projects, setProjects] = createSignal<readonly { server: string; title: string }[]>([])
  createEffect(() => {
    const pending = projects()

    const ready = pending.flatMap((request) => {
      const server = servers.list.find((conn) => ServerConnection.key(conn) === request.server)

      return server ? [{ request, server }] : []
    })

    if (ready.length === 0) return
    setProjects(pending.filter((request) => !ready.some((item) => item.request === request)))
    untrack(() =>
      ready.forEach(({ request, server }) =>
        picker({
          server,
          title: request.title,
          onSelect: (value) => {
            const directory = Array.isArray(value) ? value[0] : value

            if (!directory) return
            const key = ServerConnection.key(server)
            servers.projects.forServer(key).open(directory)
            void tabs.newDraft({ server: key, directory })
          },
        }),
      ),
    )
  })

  const toggle = (key: string, session: SessionRef) => {
    const item = provider(key, session)

    if (item?.value.region === "dock") return setDock(session, !dockOpened(session))
    const value = stateKey(session)

    if (!value) return located.hold(session, () => toggle(key, session))

    if (item === null) return

    const region = sideVisits().get(session.key)

    if (state(key, session) === "visible") {
      batch(() => {
        close(key, session)

        // Closing the last panel the region was opened for also closes the region.
        if (region && openedFor.get(region) === key && layout.panel.state(value).all.length === 0)
          tabs.setRegion(shellTab(session), "side", false)
      })

      return
    }

    // A panel opened into an open region makes the region the user's.
    if (region) openedFor.delete(region)
    open(key, session)
    const opened = sideVisits().get(session.key)

    if (!region && opened) openedFor.set(opened, key)
  }

  const setScroll = (session: SessionRef, key: string, next: { readonly x: number; readonly y: number }) => {
    const value = stateKey(session)

    if (!value) return located.hold(session, () => setScroll(session, key, next))
    layout.panel.setScroll(value, key, next)
  }

  const openSession: Sessions["open"] = (input) => {
    const target = input.server ?? input.source.server
    const info = target.data.session.get(input.sessionID)
    const parentID = info?.parentID

    const independent =
      target.id !== input.source.server.id || (!!info && input.sessionID !== input.source.id && !parentID)

    if (narrow()) selectMobile(input.source, "session")

    if (independent) {
      tabs.select(tabs.addSessionTab({ server: ServerConnection.Key.make(target.id), sessionId: input.sessionID }))
    }

    openSessionRoute({
      server: ServerConnection.Key.make(target.id),
      from: independent ? input.sessionID : input.source.id,
      sessionID: input.sessionID,
      parentID,
      reveal: input.reveal,
    })
  }

  const mounted: Attached = {
    sessions,
    openSession,
    async compose(input) {
      const source = input.source
      const directory = input.location.directory
      const workspace = input.location.workspaceID
      const current = server(source.server.id)
      if (
        !current ||
        !current.connected ||
        !current.compatible ||
        source.location?.directory !== directory ||
        source.location?.workspaceID !== workspace
      )
        throw new Error(language.t("session.composition.unavailable"))
      const client = current.client
      const route = routed()
      const view = routedView()?.()
      const targetScope = scope(current.id)
      const asset = { ...input.asset }
      if (asset.kind === "snapshot") {
        const conn = connection(current.id)
        if (!conn) throw new Error(language.t("session.composition.unavailable"))
        const context = global.ensureServerCtx(conn)
        context.projects.open(directory)
        layout.home.setSelection({ server: ServerConnection.Key.make(current.id), directory })
        stageNewComposeDraftFromSnapshot(targetScope, directory, asset.snapshot)
        navigate(ModeRoute.href("custom"))
        return
      }
      const draft = { ...initialComposeDraft("build") }
      const options = { signal: AbortSignal.any([connectionLifetime(current).signal, AbortSignal.timeout(15_000)]) }
      const live = () =>
        !options.signal.aborted &&
        current.connected &&
        current.compatible &&
        current.client === client &&
        scope(current.id) === targetScope &&
        source.location?.directory === directory &&
        source.location?.workspaceID === workspace &&
        routed() === route &&
        routedView()?.() === view
      const profile =
        asset.kind === "profile"
          ? await client["custom-profile"]
              .content({ directory, workspace, path: asset.relativePath }, options)
              .then(Schema.decodeUnknownSync(Schema.toCodecJson(CustomProfile.Info)))
              .catch((cause: unknown) => {
                const error = new Error(language.t("session.composition.profileUnreadable"), { cause })
                if (isNotFoundError(cause) && cause.data.message.startsWith("Profile not found:")) {
                  error.name = "CustomProfileNotFoundError"
                }
                throw error
              })
          : undefined
      const info =
        profile ??
        (asset.kind === "agent"
          ? Schema.decodeUnknownSync(AgentAsset.Info)(
              await client["agent-asset"].content({ directory, workspace, path: asset.relativePath }, options),
            )
          : asset.kind === "workflow"
            ? Schema.decodeUnknownSync(Schema.toCodecJson(WorkflowAsset.Info))(
                await client["workflow-asset"].content({ directory, workspace, path: asset.relativePath }, options),
              )
            : Schema.decodeUnknownSync(MCPAsset.Info)(
                await client["mcp-asset"].content({ directory, workspace, path: asset.relativePath }, options),
              ))
      if (!live()) throw new Error(language.t("session.composition.unavailable"))
      if (
        info.relativePath !== asset.relativePath ||
        (asset.revision !== undefined && info.revision !== asset.revision)
      ) {
        const error = new Error(language.t("home.custom.profile.error.changed", { path: asset.relativePath }))
        if (profile) error.name = "CustomProfileChangedError"
        throw error
      }
      const agent =
        info.kind === "agent"
          ? (await client["agent-asset"].list({ directory, workspace }, options)).assets.find(
              (entry) => entry.relativePath === info.relativePath && entry.revision === info.revision,
            )
          : undefined
      if (info.kind === "agent" && !agent)
        throw new Error(language.t("home.custom.profile.error.changed", { path: asset.relativePath }))
      if (!live()) throw new Error(language.t("session.composition.unavailable"))
      if (!profile && info.kind === "agent") {
        if (agent?.mode === "subagent") {
          draft.agents = [{ kind: "agent", relativePath: info.relativePath, revision: info.revision, name: info.name }]
        } else {
          draft.root = {
            source: "asset",
            kind: "agent",
            id: info.name,
            relativePath: info.relativePath,
            revision: info.revision,
          }
        }
      }
      if (!profile && info.kind === "workflow")
        draft.workflow = { kind: "workflow", relativePath: info.relativePath, revision: info.revision, name: info.name }
      if (!profile && info.kind === "mcp")
        draft.mcpBindings = [
          {
            serverName: info.name,
            ref: { relativePath: info.relativePath, revision: info.revision },
            transport: "stdio",
            command: [info.command, ...info.args],
          },
        ]
      const conn = connection(current.id)
      if (!conn) throw new Error(language.t("session.composition.unavailable"))
      const context = global.ensureServerCtx(conn)
      context.projects.open(directory)
      layout.home.setSelection({ server: ServerConnection.Key.make(current.id), directory })
      if (profile) stageComposeDraftFromProfile(targetScope, directory, profile)
      if (!profile) stageComposeDraft(targetScope, directory, { ...draft, dirty: true })
      navigate(ModeRoute.href("custom"))
    },
    async draft(input) {
      const current = server(input.source.server.id)

      if (
        !current ||
        current.client !== input.source.server.client ||
        current.data !== input.source.server.data ||
        current.attempt !== input.source.server.attempt ||
        !current.connected ||
        !current.compatible
      )
        throw new Error(language.t("common.requestFailed"))

      const route = routed()
      const view = routedView()?.()
      const client = current.client
      const signal = connectionLifetime(current).signal
      const live = () =>
        !signal.aborted &&
        current.connected &&
        current.compatible &&
        current.client === client &&
        routed() === route &&
        routedView()?.() === view &&
        input.source.location?.directory === input.location.directory &&
        input.source.location?.workspaceID === input.location.workspaceID
      const lifetime = { signal, live }
      const agent = input.agent
      if (agent) {
        const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) }
        const [content, catalog] = await Promise.all([
          client["agent-asset"].content(
            { directory: input.location.directory, workspace: input.location.workspaceID, path: agent.relativePath },
            options,
          ),
          client["agent-asset"].list(
            { directory: input.location.directory, workspace: input.location.workspaceID },
            options,
          ),
        ])
        if (options.signal.aborted || !live()) throw new Error(language.t("common.requestFailed"))
        const summary = catalog.assets.find(
          (entry) => entry.relativePath === agent.relativePath && entry.revision === agent.revision,
        )
        if (
          content.relativePath !== agent.relativePath ||
          content.revision !== agent.revision ||
          !summary ||
          summary.disabled ||
          summary.hidden ||
          summary.mode === "subagent"
        )
          throw new Error(language.t("newSession.agent.handoffChanged"))
      }

      await tabs
        .newDraft(
          {
            server: ServerConnection.Key.make(input.source.server.id),
            directory: input.location.directory,
            location: { ...input.location },
            worktree: input.location.directory,
            mode: agent ? "coding" : "chat",
            agent,
          },
          input.text,
          undefined,
          lifetime,
        )
        .catch((error: unknown) => {
          if (error instanceof Error && error.cause === lifetime) throw new Error(language.t("common.requestFailed"))
          throw error
        })
    },
    async insertText(input) {
      const target = input.target
      const location = target.location
      const text = input.text
      const current = server(target.server.id)

      if (
        !current ||
        current.client !== target.server.client ||
        current.data !== target.server.data ||
        current.attempt !== target.server.attempt ||
        !location
      )
        throw new Error(language.t("common.requestFailed"))

      const tab = {
        type: "session" as const,
        server: ServerConnection.Key.make(target.server.id),
        sessionId: target.id,
      }

      const scopeKey = scope(target.server.id)
      const saved = { dir: base64Encode(location.directory), id: target.id }
      const release = tabs.retain(tab)

      try {
        const composer = createTabComposerState(tabs, tab, scopeKey, saved, undefined, platform)
        await composer.ready.promise
        createComposerEditorActions(composer.store).addText(text)
      } finally {
        release()
      }
    },
    content: (input) => (
      <Suspense>
        <TargetContent {...input} open={openSession} />
      </Suspense>
    ),
    current,
    screen,
    scope,
    scoped: layout.sessionState.track,
    project: (server, title) => setProjects((pending) => [...pending, { server, title }]),
    font: () => terminalFontFamily(settings.appearance.terminalFont()),
    routing: useIsRouting(),
    path: () => `${location.pathname}${location.search}`,
    keybind: command.keybindParts,
    matches: command.matches,
    servers: () => global.servers.list().map(ServerConnection.key),
    server,
    // SAFETY: an extension names a page it contributed through `SettingsPage`, which settings lists as an extension tab.
    settings: (page) => surface.open(page as Parameters<typeof surface.open>[0]),
    layout: {
      ready: layout.ready,
      open,
      close,
      toggle,
      state,
      stored(extension, session) {
        const value = stateKey(session)

        if (!value) return []
        const prefix = `${extension}:`

        return layout.panel
          .state(value)
          .all.flatMap((key) => (key.startsWith(prefix) ? [key.slice(prefix.length)] : []))
      },
      side: {
        opened: sideOpened,
        toggle: (session) => tabs.setRegion(shellTab(session), "side", !sideOpened(session)),
      },
      // Open is the stored preference's default, which holds until a session screen shows the preference.
      sidebar: { opened: () => sidebar()?.opened() ?? true },
      dock: {
        opened: dockOpened,
        placement: settings.general.terminalPlacement,
      },
      scroll: {
        get(session, key) {
          const value = stateKey(session)

          return value ? layout.panel.scroll(value, key) : undefined
        },
        set: setScroll,
      },
    },
  }

  return {
    /**
     * Mounts the interface for the HostApis; returns its detach. Called as the routes first render, which waits for
     * every extension to settle, so writes and dialogs made before then apply after that render.
     */
    attach: () => apis.attach(mounted),
    /** The routed `MountedSession`. */
    current,
    region(value: Region) {
      setRegion(() => value)

      return () => {
        if (region() === value) setRegion(undefined)
      }
    },
    /** The session screen's inner sidebar preference, which `Layout.sidebar` reads. */
    sidebar(value: PanelSidebar) {
      setSidebar(() => value)

      return () => {
        if (sidebar() === value) setSidebar(undefined)
      }
    },
    /** Workspace files the routed session's side tabs show, in strip order, and the selected one. */
    files: {
      opened,
      active: () => region()?.selected()?.tab.file,
    },
    mobile: {
      current: mobileView,
      select(view: string) {
        const session = current()

        if (session) selectMobile(session, view)
      },
    },
    /** A screen started rendering: `Screen.current` returns it only while its session matches the route. */
    screen(value: SessionScreen) {
      setScreen(() => value)

      return () => {
        if (screen() === value) setScreen(undefined)
      }
    },
    /** A session screen mounted: `Sessions.current` reads its object for the routed session. */
    mount(view: Accessor<MountedSession>) {
      setRoutedView(() => view)

      return () => {
        if (routedView() === view) setRoutedView(undefined)
      }
    },
    /** Starts loading every extension's declared session stores for a session the screen routes. */
    preload(view: MountedSession) {
      untrack(() => host.preload(view))
    },
  }
}
