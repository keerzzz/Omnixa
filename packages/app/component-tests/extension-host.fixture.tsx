import { Location } from "@omnixa/schema/location"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { DialogProvider } from "@omnixa/ui/context/dialog"
import {
  Panel,
  type Appearance,
  type Build,
  type ComposerTarget,
  type Definition,
  type Keybinds,
  type Layout,
  type Locale,
  type MountedSession,
  type Router,
  type Servers,
  type SessionScreen,
  type SessionTargetRef,
  type Setup,
  type Storage,
  type StoreOptions,
  type Workspaces,
} from "@omnixa/gui-extensions/sdk"
import {
  createComponent,
  createMemo,
  createSignal,
  getOwner,
  onCleanup,
  runWithOwner,
  Show,
  type ParentProps,
} from "solid-js"
import { createStore, produce } from "solid-js/store"
import { Schema, type Types } from "effect"
import { render } from "solid-js/web"
import { PlatformProvider, type Platform } from "@/runtime/platform/platform"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { ServerScope } from "@/runtime/server/scope"
import { ExtensionHostProvider, useExtensionHost, type HostApiFactories } from "../src/runtime/extension/host"
import { createHostApis } from "../src/runtime/extension/host-apis"
import { createInstalled } from "../src/runtime/extension/installed"
import { extensionEnabled, type Bridge } from "@omnixa/gui-extensions/sdk/bridge"
import { createRegion, RegionContent } from "../src/runtime/extension/panels"
import { ExtensionSlot, useWorkspaceView, useToolRenderers } from "../src/runtime/extension/render"
import toolResults from "@omnixa/gui-extensions/tool-results"
import toolResultsSetup from "@omnixa/gui-extensions/tool-results/renderer"
import { builtins } from "@omnixa/gui-extensions/renderer"
import { CurrentSessionProviders, storyDocument, storyPatchFile, storyTool } from "@omnixa/session-ui/storybook"
import { CurrentContextToolGroup } from "@omnixa/session-ui/tool-renderer"
import { createComposerEditor } from "../src/composer/editor/interaction"
import { Composer } from "../src/composer/composer"
import type { ComposerModel } from "../src/composer/model"
import type { ComposerPersistedState } from "../src/composer/types"
import { selectedModel } from "../src/composer/composer.stories"
import { persistedHandle } from "../src/runtime/extension/stores"
import { LanguageProvider } from "../src/runtime/i18n/language"
import { createSettingsPages } from "../src/runtime/extension/settings-pages"
import { GuiExtensionsSettings } from "../src/runtime/extension/settings-page-dev"
import { PackageControls } from "../src/runtime/extension/package-controls"

export {
  bindExtension,
  useExtension,
  Contract,
  createKeyed,
  Panel,
  SettingsPage,
  Slot,
  Store,
  ToolRenderer,
  WorkspaceView,
} from "@omnixa/gui-extensions/sdk"

export { toolResults, toolResultsSetup }

export const workspaceViewDefinitions: readonly Definition[] = builtins.filter((definition) =>
  ["work-workbench", "assistant-notebook", "session-navigation", "asset-prompts", "asset-skills"].includes(
    definition.id,
  ),
)

export { Schema }

export { LanguageProvider }

export { WebPanelManagementEntry } from "../src/runtime/extension/web-panel-management"

type ExtensionHost = ReturnType<typeof useExtensionHost>

/** What the app interface hands the real host APIs when it mounts. */
type Interface = Parameters<ReturnType<typeof createHostApis>["attach"]>[0]

/** The host APIs a mounted fixture created, once it rendered. */
type Captured = { apis?: ReturnType<typeof createHostApis> }

/** A value the fixture's storage holds as JSON. */
type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json }

export { createComponent, createMemo, createSignal, getOwner, onCleanup, render, runWithOwner }

const layout: Layout = {
  narrow: () => false,
  ready: () => true,
  open() {},
  close() {},
  toggle() {},
  state: () => "closed",
  stored: () => [],
  side: { opened: () => false, toggle() {} },
  sidebar: { opened: () => true },
  dock: { opened: () => false, placement: () => "bottom" },
  scroll: { get: () => undefined, set() {} },
  settings() {},
  project() {},
}

const build: Build = { version: "", channel: "dev", platform: "desktop", packaged: false }

const locale: Locale = { locale: () => "en", direction: () => "ltr", setDirection() {} }

const appearance: Appearance = { font: () => "monospace" }

const router: Router = { routing: () => false, path: () => "/" }

const keybinds: Keybinds = { keybind: () => [], keys: (bind) => bind.split("+"), matches: () => false }

const servers: Servers = { list: () => [], get: () => undefined }

const workspaces: Workspaces = { on: () => () => undefined }

/** Every HostApi faked at its boundary, with the given storage. */
function fakeApis(
  storage: (extension: string) => Storage,
  compose: Interface["compose"] = () => Promise.reject(new Error("The fixture has no Compose workspace")),
  customLayout: Layout = layout,
): HostApiFactories {
  return {
    build: () => build,
    locale: () => locale,
    appearance: () => appearance,
    router: () => router,
    keybinds: () => keybinds,
    servers: () => servers,
    workspaces: () => workspaces,
    desktop: () => undefined,
    sessions: () => ({
      list: () => [],
      current: () => undefined,
      target: (input) => ({
        key: `${input.server.id}\n${input.sessionID}`,
        id: input.sessionID,
        server: input.server,
        location: undefined,
      }),
      content: () => null,
      open() {},
      openTask: () => false,
      openCommunication: () => false,
      draft: async () => undefined,
      compose,
      insertText: async () => undefined,
    }),
    screen: () => ({ current: () => undefined }),
    layout: () => customLayout,
    storage,
    system: () => ({ copy: async () => {}, save: async () => false, openExternal() {} }),
    embeds: () => ({ View: () => null, capture: async () => undefined }),
  }
}

/** The fake HostApis' app interface, which is always mounted: a dialog shows at once. */
function mounted(run: () => void) {
  run()

  return () => undefined
}

/** Storage that no test of `mountExtensionHost` reads. */
const unused = (): Storage => {
  throw new Error("The fixture extension reads no storage")
}

/** Resolves once `check` holds, checking every frame; rejects after five seconds. */
export async function until(check: () => boolean) {
  const deadline = performance.now() + 5000

  while (!check()) {
    if (performance.now() > deadline) throw new Error("The fixture never reached the expected state")
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
}

/** Mounts the real extension host with one extension whose every renderer load settles when the test says so. */
export function mountExtensionHost() {
  const loads: PromiseWithResolvers<{ default: Setup<Definition> }>[] = []
  const [disabled, setDisabled] = createSignal<ReadonlySet<string>>(new Set())
  const hosts: ExtensionHost[] = []
  const container = document.createElement("div")
  document.body.appendChild(container)

  function Capture() {
    hosts.push(useExtensionHost())

    return null
  }

  const dispose = render(
    () => (
      <LanguageProvider locale="en">
        <DialogProvider>
          <ExtensionHostProvider
            definitions={[
              {
                id: "fixture",
                renderer: () => {
                  const load = Promise.withResolvers<{ default: Setup<Definition> }>()
                  loads.push(load)

                  return load.promise
                },
              },
            ]}
            disabled={disabled}
            apis={fakeApis(unused)}
            whenMounted={mounted}
          >
            <Capture />
          </ExtensionHostProvider>
        </DialogProvider>
      </LanguageProvider>
    ),
    container,
  )

  return {
    unmount: () => {
      dispose()
      container.remove()
    },
    /** Resolves the nth renderer load (the first by default) with this setup. */
    load: (setup: Setup<Definition>, index = 0) => loads[index].resolve({ default: setup }),
    /** Rejects the nth renderer load. */
    fail: (index: number, cause: unknown) => loads[index].reject(cause),
    /** Renderer loads requested so far. */
    count: () => loads.length,
    reload: () => hosts[0]?.reload("fixture"),
    disable: () => setDisabled(new Set(["fixture"])),
    enable: () => setDisabled(new Set<string>()),
    status: () => hosts[0]?.state.status.fixture,
    /** Contributions the host holds for a registry; readable after the host unmounts. */
    entries: (registry: string) => hosts[0]?.state.entries[registry]?.length ?? 0,
  }
}

/**
 * Mounts the real host over these definitions, before any session mounts, with the HostApis faked at their
 * boundary. Storage is the real persisted store of a desktop window whose reads wait until `release()`; `stored` seeds
 * it. Renders the `window.bottom` slot once the startup gate opens.
 */
export function mountExtensions(input: {
  definitions: readonly Definition[]
  disabled?: readonly string[]
  bridge?: Parameters<typeof createInstalled>[0]
  stored?: Readonly<Record<string, Json>>
  /** Shows the production extension center for package preview and status-label contracts. */
  settings?: boolean
  /** Renders the production package lifecycle controls with immutable synthetic preview bytes. */
  packageControls?: Parameters<typeof PackageControls>[0]
  toolResults?: { label: string; directory: string }
  workspaceViews?: { label: string; disposed: string[] }
  responseActions?: () => Parameters<typeof ExtensionSlot<"session.response.actions">>[0]["input"]
  /** Mounts the production Composer with the supplied state and target. */
  composer?: Parameters<typeof FixtureComposer>[0]["state"]
  /** Handles saved-asset Compose requests at the fake HostApi boundary. */
  compose?: Interface["compose"]
  /**
   * Renders the Composer action row for this target. The fixture supplies the slot's own structural fields, so a
   * test states only the target and the action it wants to observe.
   */
  composerActions?: {
    session: SessionTargetRef
    active?: boolean
    draftAgent?: string
  }
}) {
  const held = Promise.withResolvers<void>()

  /** The Composer slot's structural fields; a test supplies only the target and the action it observes. */
  const composerActionsInput = (position: NonNullable<typeof input.composerActions>) => ({
    // Make an unexpected dependency on a screen model fail at the point of use.
    screen: {
      get file(): never {
        throw new Error("No file model in this fixture")
      },
      get comment(): never {
        throw new Error("No comments in this fixture")
      },
      get composer(): never {
        throw new Error("No composer in this fixture")
      },
    } satisfies SessionScreen,
    source: {
      ...position.session,
      tab: position.session.key,
      pending: false,
      visit: {},
      directory: position.session.location?.directory ?? "/repo",
      local: true,
      project: undefined,
      listedProject: undefined,
      background: [],
    } satisfies MountedSession,
    session: position.session,
    active: position.active ?? true,
    draftAgent: position.draftAgent,
  })

  const [disabled, setDisabled] = createSignal<ReadonlySet<string>>(new Set(input.disabled ?? []))
  const hosts: ExtensionHost[] = []
  const container = document.createElement("div")
  document.body.appendChild(container)

  const platform: Platform = {
    platform: "desktop",
    windowID: "extension-host-fixture",
    extensions: input.bridge,
    openExternal: () => undefined,
    openDirectoryPickerDialog: async () => null,
    restart: async () => undefined,
    notify: async () => undefined,
    storage: () => ({
      getItem: async (key: string) => {
        await held.promise

        return key in (input.stored ?? {}) ? JSON.stringify(input.stored?.[key]) : null
      },
      setItem: async () => undefined,
      removeItem: async () => undefined,
    }),
  }

  const storage = (extension: string): Storage => ({
    store<S extends Schema.ConstraintCodec<object, unknown>>(key: string, options: StoreOptions<S>) {
      const pair = persisted(Persist.global(`extension.${extension}.${key}`), options.schema, options.initial, platform)

      return persistedHandle({ store: pair[0], set: pair[1], init: pair[3].promise, flush: pair[4] })
    },
    memory: (_key, options) => {
      const [value, set] = createStore(options.initial)

      return [value, (mutation) => set(produce(mutation))] as const
    },
    remove() {},
  })

  const [panelTabs, setPanelTabs] = createStore<{
    tabsBySession: Record<string, string[]>
    activeBySession: Record<string, string | undefined>
    sideOpened: boolean
  }>({
    tabsBySession: {},
    activeBySession: {},
    sideOpened: false,
  })

  const sessionKeyFor = (target?: SessionTargetRef) =>
    target?.key ?? input.responseActions?.().source.key ?? "__default__"

  const fixtureLayout: Layout = {
    ...layout,
    open(key, target) {
      const sk = sessionKeyFor(target)
      const existing = panelTabs.tabsBySession[sk] ?? []

      if (!existing.includes(key)) {
        setPanelTabs("tabsBySession", sk, [...existing, key])
      }

      setPanelTabs("activeBySession", sk, key)
      setPanelTabs("sideOpened", true)
    },
    close(key, target) {
      const sk = sessionKeyFor(target)
      const next = (panelTabs.tabsBySession[sk] ?? []).filter((item) => item !== key)
      setPanelTabs("tabsBySession", sk, next)

      if (panelTabs.activeBySession[sk] === key) {
        setPanelTabs("activeBySession", sk, next.at(-1))

        if (next.length === 0) setPanelTabs("sideOpened", false)
      }
    },
    toggle(key, target) {
      if (fixtureLayout.state(key, target) === "active") {
        fixtureLayout.close(key, target)

        return
      }

      fixtureLayout.open(key, target)
    },
    state(key, target) {
      const sk = sessionKeyFor(target)

      if (panelTabs.sideOpened && panelTabs.activeBySession[sk] === key) return "active"

      if ((panelTabs.tabsBySession[sk] ?? []).includes(key)) return "open"

      return "closed"
    },
    stored(target) {
      return panelTabs.tabsBySession[sessionKeyFor(target)] ?? []
    },
    side: {
      opened: () => panelTabs.sideOpened,
      toggle: () => setPanelTabs("sideOpened", (opened) => !opened),
    },
  }

  function MountedHost() {
    const installed = input.bridge ? createInstalled(input.bridge) : undefined

    const disabledState = createMemo(() => {
      if (!installed) return disabled()

      const state = installed.enableState()

      if (!state) return undefined

      return new Set(
        input.definitions.flatMap((definition) => (extensionEnabled(definition, state) ? [] : [definition.id])),
      )
    })

    return (
      <ExtensionHostProvider
        definitions={input.definitions}
        disabled={disabledState}
        apis={fakeApis(storage, input.compose, fixtureLayout)}
        whenMounted={mounted}
      >
        <Capture />
      </ExtensionHostProvider>
    )
  }

  const fixtureSidebar = { opened: () => false, width: () => 0, transition: () => false, resize() {}, toggle() {} }

  function FixtureResponseActions(props: { getInput: NonNullable<typeof input.responseActions> }) {
    const view = () => props.getInput().source
    const screen = props.getInput().screen

    const region = createRegion({
      region: "side",
      view,
      screen,
      tabs: () => {
        const sk = view().key

        return {
          all: () => panelTabs.tabsBySession[sk] ?? [],
          active: () => panelTabs.activeBySession[sk],
          setAll: (all) => setPanelTabs("tabsBySession", sk, all),
          setActive: (tab) => setPanelTabs("activeBySession", sk, tab),
          close: (tab) => fixtureLayout.close(tab, view()),
          remap: (rewrite) => {
            const current = panelTabs.tabsBySession[sk] ?? []
            const rewritten = Array.from(new Set(current.map(rewrite)))

            if (rewritten.length !== current.length || rewritten.some((k, idx) => k !== current[idx])) {
              setPanelTabs("tabsBySession", sk, rewritten)
            }
          },
        }
      },
    })

    return (
      <>
        <div data-fixture-response-actions="">
          <ExtensionSlot at="session.response.actions" input={props.getInput()} />
        </div>
        <Show when={panelTabs.sideOpened && Boolean(region.selected())}>
          <div data-fixture-side-region="">
            <RegionContent
              region={region}
              view={view()}
              screen={screen}
              frame={{
                shown: () => true,
                present: () => true,
                placement: () => "side",
                reserve: () => false,
                animate: () => false,
                sidebar: fixtureSidebar,
              }}
            />
          </div>
        </Show>
      </>
    )
  }

  const navigation: ReturnType<typeof createSettingsPages>[] = []

  function Capture() {
    const host = useExtensionHost()
    navigation.push(createSettingsPages())
    hosts.push(host)

    return (
      <Show when={host.ready()}>
        <Show when={input.settings}>
          <GuiExtensionsSettings />
        </Show>
        <Show when={input.packageControls} keyed>
          {(props) => <PackageControls {...props} />}
        </Show>
        <Show when={input.toolResults} keyed>
          {(target) => <FixtureToolResults target={target} />}
        </Show>
        <Show when={input.workspaceViews} keyed>
          {(state) => <FixtureWorkspaceViews state={state} />}
        </Show>
        <Show when={input.responseActions}>{(getInput) => <FixtureResponseActions getInput={getInput()} />}</Show>
        <Show when={input.composerActions} keyed>
          {(position) => (
            <div data-fixture-composer-actions="">
              <ExtensionSlot at="session.composer.actions" input={composerActionsInput(position)} />
            </div>
          )}
        </Show>
        <Show when={input.composer} keyed>
          {(state) => <FixtureComposer state={state} />}
        </Show>
        <ExtensionSlot at="window.bottom" input={{}} />
      </Show>
    )
  }

  const dispose = render(
    () => (
      <LanguageProvider locale="en">
        <PlatformProvider value={platform}>
          <DialogProvider>
            <MountedHost />
          </DialogProvider>
        </PlatformProvider>
      </LanguageProvider>
    ),
    container,
  )

  return {
    container,
    unmount: () => {
      dispose()
      container.remove()
    },
    /** Lets the held storage reads answer. */
    release: () => held.resolve(),
    disable: (ids: readonly string[]) => setDisabled(new Set(ids)),
    reload: (id: string) => hosts[0]?.reload(id),
    ready: () => hosts[0]?.ready() ?? false,
    status: (id: string) => hosts[0]?.state.status[id],
    failure: (id: string) => hosts[0]?.state.failures[id],
    settingsNavigation: () => ({
      items: navigation[0].items().map((item) => item.value.id),
      tabs: [...navigation[0].tabs()],
      sections: navigation[0].sections("general").map((item) => item.value.id),
    }),
    entries: (registry: string) => hosts[0]?.state.entries[registry]?.length ?? 0,
  }
}

function FixtureWorkspaceViews(props: { state: { label: string; disposed: string[] } }) {
  const work = useWorkspaceView("work")
  const notebook = useWorkspaceView("notebook")
  const sessions = useWorkspaceView("home-sessions")
  const projects = useWorkspaceView("session-projects")
  const prompts = useWorkspaceView("prompt-assets")
  const skills = useWorkspaceView("skill-assets")

  function Content(props: { kind: string }) {
    onCleanup(() => state.disposed.push(props.kind))

    return <p>{state.label + " " + props.kind}</p>
  }

  const state = props.state

  return (
    <section data-fixture-workspace-views={state.label}>
      <work.Content>{() => <Content kind="work" />}</work.Content>
      <Show when={notebook.available()}>
        <button type="button">{state.label + " notebook entry"}</button>
      </Show>
      <notebook.Content>{() => <Content kind="notebook" />}</notebook.Content>
      <sessions.Content>{() => <Content kind="home-sessions" />}</sessions.Content>
      <projects.Content>{() => <Content kind="session-projects" />}</projects.Content>
      <prompts.Content>{() => <Content kind="prompt-assets" />}</prompts.Content>
      <skills.Content>{() => <Content kind="skill-assets" />}</skills.Content>
    </section>
  )
}

function FixtureToolResults(props: { target: { label: string; directory: string } }) {
  const toolRenderer = useToolRenderers()

  const tools = [
    storyTool("recorded-read", "read", "completed", { path: "notes/readme.md" }, { output: "Recorded read result" }),
    storyTool(
      "recorded-patch",
      "patch",
      "completed",
      {},
      {
        metadata: { files: [storyPatchFile("src/result.ts")] },
        output: "Recorded patch result",
      },
    ),
  ]

  return (
    <section data-fixture-results={props.target.label}>
      <CurrentSessionProviders
        document={storyDocument(tools)}
        directory={props.target.directory}
        toolRenderer={toolRenderer}
      >
        <CurrentContextToolGroup parts={tools} busy={false} open onOpenChange={() => undefined} />
      </CurrentSessionProviders>
    </section>
  )
}

const web: Platform = {
  platform: "web",
  openExternal: () => undefined,
  restart: async () => undefined,
  notify: async () => undefined,
}

/** A stand-in for the app interface the real host APIs attach to; each test overrides what it observes. */
function standIn(overrides: Partial<Interface>): Interface {
  return {
    sessions: () => [],
    openSession() {},
    draft: async () => undefined,
    compose: () => Promise.reject(new Error("The fixture has no Compose workspace")),
    insertText: async () => undefined,
    content: () => null,
    current: () => undefined,
    screen: () => undefined,
    scope: () => ServerScope.local,
    scoped: () => undefined,
    layout: {
      ready: () => true,
      open() {},
      close() {},
      toggle() {},
      state: () => "closed",
      stored: () => [],
      side: { opened: () => true, toggle() {} },
      sidebar: { opened: () => false },
      dock: { opened: () => false, placement: () => "bottom" },
      scroll: { get: () => undefined, set() {} },
    },
    settings() {},
    project() {},
    font: () => "fixture mono",
    routing: () => false,
    path: () => "/",
    keybind: () => [],
    matches: () => false,
    servers: () => ["local"],
    server: () => undefined,
    ...overrides,
  }
}

/** The real host over the real HostApis of a web window; `mounted`, when given, attaches as the app interface. */
function RealHost(props: ParentProps<{ definitions: readonly Definition[]; captured: Captured; mounted?: Interface }>) {
  const apis = createHostApis()
  props.captured.apis = apis

  if (props.mounted) onCleanup(apis.attach(props.mounted))

  return (
    <ExtensionHostProvider
      definitions={props.definitions}
      disabled={() => new Set<string>()}
      apis={apis.apis}
      whenMounted={apis.whenMounted}
    >
      {props.children}
    </ExtensionHostProvider>
  )
}

/**
 * Mounts the real host and HostApis, and the parts of the session screen that render extension content for the routed
 * session: the side region (`createRegion`, `RegionContent`) with every panel's tabs stored, and the
 * `session.panel.end` slot, whose input the screen builds this way. `route(id)` routes a session the way the screen
 * does: a new session object each time, delivered through the same reactive inputs, while the one screen object
 * `ctx.screen` returns follows the route. Its composer records which session each attachment reached.
 */
export function mountSessionRegion(input: { definitions: readonly Definition[]; active: string }) {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const hosts: ExtensionHost[] = []
  const captured: Captured = {}
  const attached: string[] = []

  const object = (id: string) => {
    const value = { key: `fixture\n${id}`, id, tab: id, pending: false, location: { directory: "/repo" }, visit: {} }

    // SAFETY: the region and slot pass the object through; the test's extension reads only `key` and `id`.
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- see SAFETY above
    return value as unknown as MountedSession
  }

  const [view, setView] = createSignal(object("a"))
  const [routed, setRouted] = createSignal(true)

  const route = {
    composer: { attach: () => void attached.push(view().id), update() {}, detach() {} },
  }

  // SAFETY: the test's extension reads only `composer.attach` of the screen.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- see SAFETY above
  const screen = route as unknown as SessionScreen

  const sidebar = { opened: () => false, width: () => 0, transition: () => false, resize() {}, toggle() {} }

  function Region() {
    const host = useExtensionHost()
    hosts.push(host)
    // Every panel's `main` tab is stored, and `active` selected, as a strip restored after a reload.
    const all = () => host.items(Panel).map((item) => `${item.extension}:main`)

    const region = createRegion({
      region: "side",
      view,
      screen,
      tabs: () => ({
        all,
        active: () => input.active,
        setAll() {},
        setActive() {},
        close() {},
        remap() {},
      }),
    })

    return (
      <Show when={host.ready()}>
        <ExtensionSlot
          at="session.panel.end"
          input={{
            get session() {
              return view()
            },
            screen,
          }}
        />
        <RegionContent
          region={region}
          view={view()}
          screen={screen}
          frame={{
            shown: () => true,
            present: () => true,
            placement: () => "side",
            reserve: () => false,
            animate: () => false,
            sidebar,
          }}
        />
      </Show>
    )
  }

  const dispose = render(
    () => (
      <LanguageProvider locale="en">
        <PlatformProvider value={web}>
          <DialogProvider>
            <RealHost
              definitions={input.definitions}
              captured={captured}
              mounted={standIn({ current: () => (routed() ? view() : undefined), screen: () => screen })}
            >
              <Region />
            </RealHost>
          </DialogProvider>
        </PlatformProvider>
      </LanguageProvider>
    ),
    container,
  )

  return {
    container,
    /** Routes a session: the screen creates a new session object for it. */
    route: (id: string) => setView(object(id)),
    /** The route leaves while its old screen has not unmounted yet. */
    leave: () => setRouted(false),
    /** The session each composer attachment reached, in order. */
    attached,
    status: (id: string) => hosts[0]?.state.status[id],
    unmount: () => {
      dispose()
      container.remove()
    },
  }
}

/**
 * Mounts the real host over the real HostApis of a web window, before the app interface mounts. `attach()` mounts a
 * stand-in for the interface: its layout records each write and reports a tab it opened as visible, its server is
 * the local one, and its mono font is "fixture mono".
 */
export function mountHostApis(input: { definitions: readonly Definition[] }) {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const writes: string[] = []
  const [opened, setOpened] = createSignal<readonly string[]>([])
  const hosts: ExtensionHost[] = []
  const captured: Captured = {}
  const layout = standIn({}).layout

  const mounted = standIn({
    openSession: (input) => void writes.push(`session ${input.source.key} ${input.sessionID} ${input.reveal ?? ""}`),
    layout: {
      ...layout,
      open(key) {
        writes.push(`open ${key}`)
        setOpened((keys) => [...keys, key])
      },
      close: (key) => void writes.push(`close ${key}`),
      toggle: (key) => void writes.push(`toggle ${key}`),
      state: (key) => (opened().includes(key) ? "visible" : "closed"),
      scroll: { get: () => undefined, set: (_session, key) => void writes.push(`scroll ${key}`) },
    },
    settings: (page) => void writes.push(`settings ${page}`),
  })

  function Capture() {
    hosts.push(useExtensionHost())

    return null
  }

  const dispose = render(
    () => (
      <LanguageProvider locale="en">
        <PlatformProvider value={web}>
          <DialogProvider>
            <RealHost definitions={input.definitions} captured={captured}>
              <Capture />
            </RealHost>
          </DialogProvider>
        </PlatformProvider>
      </LanguageProvider>
    ),
    container,
  )

  return {
    /** Layout writes the interface received, in order. */
    writes,
    /** Mounts the interface. */
    attach: () => void captured.apis?.attach(mounted),
    status: (id: string) => hosts[0]?.state.status[id],
    unmount: () => {
      dispose()
      container.remove()
    },
  }
}

/**
 * The real Composer over a draft the test seeds: the editor controller owns the prompt, the attachments, and the
 * model, and the Composer renders its own toolbar entries through the extension host. Withdrawing a contribution
 * therefore exercises the product's own state, not a stand-in.
 */
function FixtureComposer(props: {
  state: { draft: string; attachments: readonly string[]; model: string; target: ComposerTarget }
}) {
  const [draft, setDraft] = createStore<ComposerPersistedState>({
    prompt: [
      { type: "text", content: props.state.draft, start: 0, end: props.state.draft.length },
      ...props.state.attachments.map((name, index) => ({
        type: "path" as const,
        id: `attachment-${index}`,
        filename: name,
        mime: "text/plain",
        path: `/repo/${name}`,
      })),
    ],
    cursor: props.state.draft.length,
    model: { providerID: "omnixa", modelID: "fixture-model", variant: "balanced" },
    context: { items: [] },
  })

  const editor = createComposerEditor({
    store: [draft, setDraft],
    commands: () => [],
    context: () => [],
    searchContextFiles: () => [],
    view: {
      placeholder: () => "Prompt",
      agent: { options: () => [], current: () => "", onSelect: () => undefined },
      variant: { options: () => [], current: () => "", onSelect: () => undefined },
      submit: {
        stopping: () => false,
        working: () => false,
        onSubmit: () => undefined,
        onStop: () => undefined,
      },
    },
  })

  // The selection reads the draft store, so clearing the model there is visible here and the assertion can fail.
  const option = () => {
    const model = draft.model

    // A group reference selects a model group, not a model, so this Composer then has no current model.
    if (!model || !("modelID" in model)) return undefined

    return { ...selectedModel, name: props.state.model, id: model.modelID, providerID: model.providerID }
  }

  const modelKey = () => {
    const selected = option()

    return selected ? `${selected.providerID}:${selected.id}` : "none"
  }

  const model = {
    ...editor,
    model: {
      selection: {
        ready: Object.assign(() => true, { promise: undefined }),
        current: option,
        key: () => ({ providerID: "omnixa", modelID: "fixture-model" }),
        groups: () => [],
        recent: () => [option()].flatMap((item) => (item ? [item] : [])),
        list: () => [option()].flatMap((item) => (item ? [item] : [])),
        cycle() {},
        set() {},
        visible: () => true,
        setVisibility() {},
        variant: {
          configured: () => "balanced",
          selected: () => "balanced",
          current: () => "balanced",
          list: () => ["balanced"],
          set() {},
          cycle() {},
        },
      },
      paid: true,
      loading: false,
    },
  } satisfies ComposerModel

  return (
    <div>
      {/* The Composer's own selection, read from the draft store while its contribution entry is withdrawn. */}
      <span data-fixture-composer-model-value="">{modelKey()}</span>
      <Composer model={model} target={props.state.target} borderUnderlay />
    </div>
  )
}

export const packageLocation = (directory: string) =>
  Schema.decodeUnknownSync(Location.PublicInfo)({ directory, project: { id: "test", directory, canonical: directory } })

/** Synthetic inspection and management replies only. The fixture never supplies a renderer or an archive. */
export function mountComposerPackage(approvedDigest?: string) {
  const release = {
    id: "review",
    name: "Review",
    version: "1",
    digest: "d".repeat(64),
    capabilities: [
      "asset.agent",
      "asset.profile",
      "tool.read:notes/*",
      "window.session.composer.actions",
      "window.session.compose",
    ],
  }

  const target = { instance: "synthetic-instance", location: packageLocation("/approved/a") }
  const calls: string[] = []
  const operations: LocalPackage.Action[] = []
  let status: LocalPackage.Status = { ...target, packages: [], desktop: [], pending: [] }
  let failNextError: string | undefined
  let revoke: ((instance: string, directory?: string) => void) | undefined
  let held: ReturnType<typeof Promise.withResolvers<void>> | undefined

  const legacy = () => {
    throw new Error("Unexpected legacy manager call")
  }

  const bridge: Bridge = {
    packaged: true,
    call: async () => undefined,
    subscribe: async () => ({ available: false }),
    on: () => () => {},
    embed() {},
    capture: async () => undefined,
    runMenubarItem() {},
    configure() {},
    manager: {
      initial: Promise.resolve([]),
      list: async () => [],
      enable: legacy,
      disable: legacy,
      reload: legacy,
      install: legacy,
      remove: legacy,
      source: legacy,
      asset: legacy,
      preview: async () => ({
        manifest: {
          schema: "omnixa.local-package/1",
          id: release.id,
          name: release.name,
          version: release.version,
          hostVersion: "test",
          capabilities: release.capabilities,
          assets: [
            { kind: "agent", path: "agents/review/AGENT.md" },
            { kind: "profile", path: "custom-profiles/review.md" },
          ],
          renderer: "renderer.cjs",
          imports: { renderer: ["@omnixa/gui-extensions/sdk"] },
        },
        issues: ["executable"],
        contentDigest: release.digest,
        files: [{ path: "renderer.cjs", byteLength: 1, digest: "e".repeat(64) }],
      }),
      connection: async () => ({
        server: "http://127.0.0.1:4100",
        instance: target.instance,
        directories: [target.location.directory],
        approvedDigest,
      }),
      onPackageRevoked(listener) {
        revoke = listener

        return () => {
          revoke = undefined
        }
      },
      async managePackage({ operation }) {
        calls.push(operation.action)
        operations.push(operation)

        if (failNextError && operation.action !== "list") {
          const message = failNextError
          failNextError = undefined
          throw new Error(message)
        }

        const reply = status

        if (held) await held.promise

        return reply
      },
    },
  }

  const mounted = mountExtensions({ settings: true, bridge, definitions: [] })

  return {
    calls,
    operations,
    reply(
      input: Pick<LocalPackage.Status, "active" | "mounted" | "windowConflicts"> & {
        enabled?: boolean
        version?: string
      },
    ) {
      const selected = input.version ? { ...release, version: input.version } : release
      const rows = input.enabled === undefined ? [] : [{ selected, enabled: input.enabled }]
      status = {
        ...target,
        packages: rows,
        desktop: rows,
        pending: [],
        active: input.active,
        mounted: input.mounted,
        windowConflicts: input.windowConflicts,
      }
    },
    failNext(message: string) {
      failNextError = message
    },
    pending(input: {
      action: "enable" | "install"
      digest?: string
      version?: string
      update?: boolean
      phase?: "backend" | "window"
      error?: string
    }) {
      const selected = input.version ? { ...release, version: input.version } : release
      const before = input.action === "enable" || input.update ? { selected, enabled: false } : null

      const command: Types.Mutable<LocalPackage.Command> = {
        id: selected.id,
        version: selected.version,
        digest: input.digest ?? selected.digest,
        action: input.action,
        operation: "interrupted",
        window: 1,
        port: 4100,
        confirmed: 1,
        location: target.location,
        before,
      }

      if (input.phase) command.phase = input.phase

      if (input.error) command.error = input.error

      status = {
        ...target,
        packages: before ? [before] : [],
        desktop: [{ selected, enabled: input.action === "enable" }],
        pending: [command],
      }
    },
    hold() {
      held = Promise.withResolvers<void>()
    },
    release() {
      held?.resolve()
      held = undefined
    },
    revoke: (instance: string, directory?: string) => revoke?.(instance, directory),
    unmount: mounted.unmount,
  }
}
