import { ScrollView } from "@omnixa/ui/scroll-view"
import { createMediaQuery } from "@solid-primitives/media"
import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect, createMemo, createSignal, createUniqueId, For, Show, Suspense, lazy, type JSX } from "solid-js"
import { Schema } from "effect"
import { createStore } from "solid-js/store"
import type { AssistantPresetPreset } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import type { Prompt } from "@/composer/state"
import { ServerConnection } from "@/runtime/server/registry"
import { ServerScope } from "@/runtime/server/scope"
import type { ServerCtx } from "@/runtime/server/runtime"
import { Persistence } from "@/runtime/persistence/schema"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { useLanguage } from "@/runtime/i18n/language"
import { useWorkspaceView } from "@/runtime/extension/render"
import { showRequestError } from "@/shell/notifications/toast"
import { useTabs } from "@/shell/tabs/tabs"
import type { AssetCreateActionState } from "./custom/asset-library"
import type { AssetKind } from "./custom/draft"
import type { KnowledgeShelf } from "./kb-workbench"
import { AgentHub } from "./agent-hub"
import { CustomComposition } from "./custom-composition"
import { createHomeController, type HomeController } from "./model"
import { createHomeProjectsController } from "./projects/controller"
import { HomeProjects } from "./projects/region"
import { createHomeScrollController, type HomeScrollController } from "./scroll"
import { createHomeSessionSearchController, type HomeSessionSearchController } from "./sessions/search"
import { createHomeSessionsController, type HomeSessionsController } from "./sessions/controller"
import { HomeSessions } from "./sessions/region"
import { HomeWorkSummary } from "./work-summary"
import { Icon } from "@omnixa/ui/icon"
import "./home.css"

const MemoryInspector = lazy(async () => {
  const { MemoryInspector } = await import("./memory-inspector")

  return { default: MemoryInspector }
})

const NotebookWorkbench = lazy(async () => {
  const { NotebookWorkbench } = await import("./notebook-workbench")

  return { default: NotebookWorkbench }
})

const KBWorkbench = lazy(async () => {
  const { KBWorkbench } = await import("./kb-workbench")

  return { default: KBWorkbench }
})

const ScheduleWorkbench = lazy(async () => {
  const { ScheduleWorkbench } = await import("./schedule-workbench")

  return { default: ScheduleWorkbench }
})

const AssistantPresetsWorkbench = lazy(async () => {
  const { AssistantPresetsWorkbench } = await import("./assistant-presets")

  return { default: AssistantPresetsWorkbench }
})

const WorkWorkbench = lazy(async () => {
  const { WorkWorkbench } = await import("./work/workbench")

  return { default: WorkWorkbench }
})

const ChatAssetLibrary = lazy(() => import("./custom/asset-library"))

export function Home() {
  const mobile = createMediaQuery("(max-width: 767px)")
  const location = useLocation()
  const home = createHomeController()
  const projects = createHomeProjectsController(home)
  const sessions = createHomeSessionsController(home)
  const search = createHomeSessionSearchController(home, sessions)
  const scroll = createHomeScrollController(sessions.data.groups)
  const language = useLanguage()
  const workbench = useWorkspaceView("work")
  const [consumers, setConsumers] = createStore({ memory: false, hub: false })

  const chatAssetsActive = () =>
    home.mode.workspace() === "chat" && new URLSearchParams(location.search).get("view") === "assets"

  const personalLocal = () => {
    const owner = home.server.focusedContext()

    return owner?.sdk.scope === ServerScope.local && owner.isLocal
  }

  const open = (id: string) => {
    const info = home.server.focusedContext()?.data.session.get(id)

    if (info) sessions.session.open(info)
  }

  return (
    <div
      data-slot="home-panel"
      class={`
        mx-[var(--shell-inline-inset,8px)] mb-[var(--shell-bottom-inset,8px)] mt-[var(--shell-top-inset,8px)] flex min-h-0 flex-1 flex-col self-stretch overflow-hidden rounded-[10px]
        bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]
      `}
    >
      <Show when={mobile()}>
        <div class="relative z-40 -mb-3 shrink-0 px-3 pt-3">
          <HomeProjects projects={projects} scroll={scroll} dropdown />
        </div>
      </Show>
      <ScrollView
        class="min-h-0 flex-1 [container-type:size]"
        thumbContainer={
          home.mode.current() === "assistant" || chatAssetsActive() ? undefined : scroll.viewport.thumbTrack()
        }
        thumbHoverTarget={
          home.mode.current() === "assistant" || chatAssetsActive() ? undefined : scroll.viewport.hoverTarget()
        }
        viewportRef={scroll.viewport.setViewport}
        onScroll={(event) => scroll.viewport.update(event.currentTarget.scrollTop)}
        onWheel={scroll.viewport.containOuterWheel}
      >
        <div data-component="home-workspace-grid" data-mode={home.mode.workspace()}>
          <Show when={!mobile()}>
            <Show
              when={home.mode.workspace() === "custom"}
              fallback={<HomeProjects projects={projects} scroll={scroll} />}
            >
              <div data-component="custom-home-navigation">
                <HomeProjects projects={projects} scroll={scroll} />
                <HomeSessions sessions={sessions} search={search} scroll={scroll} sidebar />
              </div>
            </Show>
          </Show>
          <div class="flex min-h-0 min-w-0 flex-col">
            <Show
              when={
                home.mode.workspace() === "custom" || home.mode.workspace() === "work"
                  ? home.project.selected()
                  : home.project.newSession()
              }
            >
              {(project) => (
                <div data-component="home-workspace-context" aria-label={language.t("home.workspace.current")}>
                  <Icon name="folder" size="small" />
                  <strong>{project().name ?? project().worktree.split(/[\\/]/).at(-1)}</strong>
                  <Show
                    when={
                      home.mode.workspace() !== "work" &&
                      home.server.focusedContext()?.data.location.vcs.info({ directory: project().worktree })?.branch
                        .current
                    }
                  >
                    {(branch) => (
                      <span data-slot="workspace-branch">
                        <Icon name="branch" size="small" />
                        {branch()}
                      </span>
                    )}
                  </Show>
                  <span data-slot="workspace-path" title={project().worktree}>
                    <bdi dir="ltr">{project().worktree}</bdi>
                  </span>
                </div>
              )}
            </Show>
            <Show when={home.mode.workspace() === "custom"}>
              <CustomComposition home={home} />
            </Show>
            <Show when={home.mode.workspace() === "work"}>
              <workbench.Content>
                {() => (
                  <Suspense
                    fallback={
                      <p role="status" class="py-3 text-[12px] text-v2-text-text-muted">
                        {language.t("common.loading")}
                      </p>
                    }
                  >
                    <WorkWorkbench home={home} />
                  </Suspense>
                )}
              </workbench.Content>
            </Show>
            <Show
              when={home.mode.current() === "assistant"}
              fallback={
                <Show
                  when={home.mode.workspace() === "chat"}
                  fallback={
                    <>
                      <Show when={home.mode.current() === undefined || home.mode.current() === "work"}>
                        <div class="flex flex-wrap gap-2 py-2">
                          <Button
                            type="button"
                            size="small"
                            variant="ghost"
                            aria-expanded={consumers.hub}
                            onClick={() => setConsumers("hub", !consumers.hub)}
                          >
                            {language.t("home.hub.title")}
                          </Button>
                          <Show when={home.mode.current() === undefined && personalLocal()}>
                            <Button
                              type="button"
                              size="small"
                              variant="ghost"
                              aria-expanded={consumers.memory}
                              onClick={() => setConsumers("memory", !consumers.memory)}
                            >
                              {language.t("home.memory.title")}
                            </Button>
                          </Show>
                        </div>
                      </Show>
                      <Show when={home.server.focusedContext()} keyed>
                        {(context) => (
                          <>
                            <Show
                              when={
                                consumers.hub && (home.mode.current() === undefined || home.mode.current() === "work")
                              }
                            >
                              <AgentHub
                                context={context}
                                directory={
                                  home.selection.value().directory ??
                                  context.projects.last() ??
                                  context.projects.list()[0]?.worktree ??
                                  ""
                                }
                                active={consumers.hub}
                                openSession={open}
                              />
                            </Show>
                            <Show when={personalLocal() && consumers.memory && home.mode.current() === undefined}>
                              <Suspense>
                                <MemoryInspector context={context} active={consumers.memory} openSource={open} />
                              </Suspense>
                            </Show>
                          </>
                        )}
                      </Show>
                      <Show when={home.mode.workspace() !== "custom" || mobile()}>
                        <HomeSessions sessions={sessions} search={search} scroll={scroll} />
                      </Show>
                    </>
                  }
                >
                  <ChatHome
                    home={home}
                    sessions={sessions}
                    search={search}
                    scroll={scroll}
                    assetsActive={chatAssetsActive()}
                  />
                </Show>
              }
            >
              <AssistantHome
                context={personalLocal() ? home.server.focusedContext() : undefined}
                directory={home.selection.value().directory}
                canCreate={sessions.session.canCreate()}
                onCreate={() => sessions.session.create()}
                onUsePreset={(preset) =>
                  sessions.session.create({
                    assistant: {
                      presetID: preset.id,
                      presetRevision: preset.revision,
                      presetTitle: preset.title,
                      recommendedAgent: preset.recommendedAgent,
                    },
                  })
                }
                openSource={open}
              >
                <HomeSessions sessions={sessions} search={search} scroll={scroll} embedded />
              </AssistantHome>
            </Show>
          </div>
          <HomeWorkSummary home={home} sessions={sessions} />
        </div>
      </ScrollView>
    </div>
  )
}

const chatViewKeys = ["sessions", "assets"] as const

function ChatHome(props: {
  home: HomeController
  sessions: HomeSessionsController
  search: HomeSessionSearchController
  scroll: HomeScrollController
  assetsActive: boolean
}) {
  const language = useLanguage()
  const location = useLocation()
  const navigate = useNavigate()
  const tabs = useTabs()

  const [assetCreate, setAssetCreate] = createStore<{
    kind: AssetKind
    canCreate: boolean
    create: (() => void) | undefined
  }>({
    kind: "agent",
    canCreate: false,
    create: undefined,
  })

  const selectView = (view: (typeof chatViewKeys)[number]) => {
    const params = new URLSearchParams(location.search)

    if (view === "assets") params.set("view", "assets")

    if (view === "sessions") params.delete("view")
    const nextSearch = params.toString()
    navigate(`${location.pathname}${nextSearch ? `?${nextSearch}` : ""}`)
  }

  const owner = createMemo(
    () => {
      const connection = props.home.server.focused()
      const server = connection ? ServerConnection.key(connection) : undefined
      const context = props.home.server.focusedContext()
      const directory = props.home.project.newSession()?.worktree

      return {
        connection,
        server,
        context,
        client: context?.sdk.api,
        directory: server && directory ? directory : undefined,
      }
    },
    undefined,
    {
      equals: (previous, next) =>
        previous?.server === next?.server &&
        previous?.context === next?.context &&
        previous?.client === next?.client &&
        previous?.directory === next?.directory,
    },
  )

  return (
    <>
      <div data-component="chat-home-header">
        <div data-slot="chat-view" role="group" aria-label={language.t("home.chat.view")}>
          <For each={chatViewKeys}>
            {(view) => {
              const active = () => (view === "assets" ? props.assetsActive : !props.assetsActive)

              return (
                <Button
                  type="button"
                  size="small"
                  variant={active() ? "neutral" : "ghost"}
                  aria-pressed={active()}
                  onClick={() => selectView(view)}
                >
                  {language.t(`home.chat.view.${view}`)}
                </Button>
              )
            }}
          </For>
        </div>
        <Show
          when={props.assetsActive}
          fallback={
            <Show when={props.sessions.session.canCreate()}>
              <Button
                data-action="home-new-session"
                type="button"
                variant="contrast"
                icon="edit"
                onClick={props.sessions.session.create}
              >
                {language.t("home.sessions.newInMode", { mode: language.t("newSession.mode.chat") })}
              </Button>
            </Show>
          }
        >
          <Button
            type="button"
            variant="contrast"
            icon="edit"
            disabled={!assetCreate.canCreate}
            onClick={() => assetCreate.create?.()}
          >
            {language.t(`home.chat.assets.new.${assetCreate.kind}`)}
          </Button>
        </Show>
      </div>
      <Show
        when={props.assetsActive}
        fallback={<HomeSessions sessions={props.sessions} search={props.search} scroll={props.scroll} hideCreate />}
      >
        <Show
          when={owner().directory ? owner() : undefined}
          keyed
          fallback={
            <p class="py-3 text-[13px] text-v2-text-text-muted">{language.t("home.chat.assets.noDirectory")}</p>
          }
        >
          {(selected) => (
            <div class="py-3">
              <Suspense
                fallback={
                  <p role="status" class="py-3 text-[12px] text-v2-text-text-muted">
                    {language.t("common.loading")}
                  </p>
                }
              >
                <ChatAssetLibrary
                  owner={selected}
                  active={() => props.assetsActive}
                  current={() => owner() === selected}
                  storageReady={() => true}
                  openChatDraft={(prompt: string | Prompt) => {
                    if (!selected.server || !selected.directory) return
                    void tabs
                      .newDraft(
                        {
                          server: selected.server,
                          directory: selected.directory,
                          location: { directory: selected.directory },
                          mode: "chat",
                        },
                        prompt,
                      )
                      .catch((cause: unknown) => showRequestError(cause, language.t("common.requestFailed")))
                  }}
                  openCustomCompose={() => {
                    if (!selected.server || !selected.directory) return
                    props.home.selection.set({ server: selected.server, directory: selected.directory })
                    navigate("/mode/custom?tab=compose")
                  }}
                  onCreateStateChange={(next: AssetCreateActionState) =>
                    setAssetCreate({ kind: next.kind, canCreate: next.canCreate, create: next.create })
                  }
                />
              </Suspense>
            </div>
          )}
        </Show>
      </Show>
    </>
  )
}

const persistedAssistantView = Schema.Literals(["sessions", "schedule"])

type AssistantHomeView = "sessions" | "schedule" | "presets" | "notebook" | "knowledge" | "memory"

const assistantTabLabels: Record<
  AssistantHomeView,
  | "home.sessions.search.sessions"
  | "home.schedule.title"
  | "home.assistant.tab.presets"
  | "home.notebook.title"
  | "home.kb.title"
  | "home.memory.title"
> = {
  sessions: "home.sessions.search.sessions",
  schedule: "home.schedule.title",
  presets: "home.assistant.tab.presets",
  notebook: "home.notebook.title",
  knowledge: "home.kb.title",
  memory: "home.memory.title",
}

function AssistantHome(props: {
  context?: ServerCtx
  directory?: string
  canCreate: boolean
  onCreate: () => void
  onUsePreset: (preset: AssistantPresetPreset) => void
  openSource: (id: string) => void
  children: JSX.Element
}) {
  const language = useLanguage()
  const scheduleView = useWorkspaceView("assistant-schedule")
  const presetsView = useWorkspaceView("assistant-presets")
  const notebookView = useWorkspaceView("notebook")
  const kbView = useWorkspaceView("assistant-kb")
  const memoryView = useWorkspaceView("assistant-memory")

  const [preference, setPreference] = persisted(
    Persist.global("home.assistant"),
    Persistence.struct({ view: persistedAssistantView }),
    { view: "sessions" },
  )

  const [transientTab, setTransientTab] = createSignal<AssistantHomeView | undefined>()

  const selectTab = (view: AssistantHomeView) => {
    if (view === "sessions" || view === "schedule") {
      setTransientTab(undefined)
      setPreference("view", view)

      return
    }

    setTransientTab(view)
  }

  const visibleTabs = createMemo<readonly AssistantHomeView[]>(() => {
    if (!props.context) return ["sessions"]

    return [
      "sessions",
      ...(scheduleView.available() ? (["schedule"] as const) : []),
      ...(presetsView.available() ? (["presets"] as const) : []),
      ...(notebookView.available() ? (["notebook"] as const) : []),
      ...(kbView.available() ? (["knowledge"] as const) : []),
      ...(memoryView.available() ? (["memory"] as const) : []),
    ]
  })

  const activeTab = createMemo<AssistantHomeView>(() => {
    const current = transientTab() ?? preference.view

    return visibleTabs().includes(current) ? current : (visibleTabs()[0] ?? "sessions")
  })

  const unreadReminders = () => props.context?.delivery.unreadCount() ?? 0

  return (
    <>
      <div data-component="assistant-home-header">
        <div data-slot="assistant-view" role="group" aria-label={language.t("home.assistant.view")}>
          <For each={visibleTabs()}>
            {(view) => (
              <Button
                type="button"
                size="small"
                variant={activeTab() === view ? "neutral" : "ghost"}
                data-assistant-tab={view}
                aria-pressed={activeTab() === view}
                onClick={() => selectTab(view)}
              >
                {language.t(assistantTabLabels[view])}
                <Show when={view === "schedule" && unreadReminders() > 0}>
                  <span data-slot="assistant-tab-badge" aria-hidden="true">
                    {unreadReminders()}
                  </span>
                </Show>
              </Button>
            )}
          </For>
        </div>
        <Show when={props.canCreate}>
          <Button data-action="home-new-session" type="button" variant="contrast" icon="edit" onClick={props.onCreate}>
            {language.t("home.sessions.newInMode", { mode: language.t("newSession.mode.assistant") })}
          </Button>
        </Show>
      </div>
      <Show
        when={props.context}
        keyed
        fallback={
          <>
            <p class="py-2 text-13-regular text-text-weak">{language.t("home.assistant.localOnly")}</p>
            {props.children}
          </>
        }
      >
        {(context) => (
          <AssistantLocalHome
            context={context}
            directory={props.directory}
            activeTab={activeTab()}
            selectTab={selectTab}
            canUsePreset={props.canCreate}
            onUsePreset={props.onUsePreset}
            openSource={props.openSource}
          >
            {props.children}
          </AssistantLocalHome>
        )}
      </Show>
    </>
  )
}

function AssistantLocalHome(props: {
  context: ServerCtx
  directory?: string
  activeTab: AssistantHomeView
  selectTab: (view: AssistantHomeView) => void
  canUsePreset: boolean
  onUsePreset: (preset: AssistantPresetPreset) => void
  openSource: (id: string) => void
  children: JSX.Element
}) {
  const language = useLanguage()
  const scheduleView = useWorkspaceView("assistant-schedule")
  const presetsView = useWorkspaceView("assistant-presets")
  const notebookView = useWorkspaceView("notebook")
  const kbView = useWorkspaceView("assistant-kb")
  const memoryView = useWorkspaceView("assistant-memory")
  const promptAssets = useWorkspaceView("prompt-assets")
  const skillAssets = useWorkspaceView("skill-assets")
  const id = createUniqueId()

  const [visited, setVisited] = createStore<Record<Exclude<AssistantHomeView, "sessions">, boolean>>({
    schedule: props.activeTab === "schedule",
    presets: props.activeTab === "presets",
    notebook: props.activeTab === "notebook",
    knowledge: props.activeTab === "knowledge",
    memory: props.activeTab === "memory",
  })

  createEffect(() => {
    const tab = props.activeTab

    if (tab !== "sessions" && !visited[tab]) {
      setVisited(tab, true)
    }
  })

  let knowledge: KnowledgeShelf | undefined
  let pendingEntry: string | undefined

  return (
    <div class="flex min-w-0 flex-1 flex-col">
      <div id={`${id}-sessions`} hidden={props.activeTab !== "sessions"} class="flex min-w-0 flex-1 flex-col">
        {props.children}
      </div>

      <div id={`${id}-schedule`} hidden={props.activeTab !== "schedule"}>
        <Show when={visited.schedule && scheduleView.available()}>
          <scheduleView.Content>
            {() => (
              <Suspense fallback={<p role="status">{language.t("common.loading")}</p>}>
                <ScheduleWorkbench
                  context={props.context}
                  active={props.activeTab === "schedule"}
                  canOpenSession={(sessionID) => Boolean(props.context.data.session.get(sessionID))}
                  openSession={props.openSource}
                />
              </Suspense>
            )}
          </scheduleView.Content>
        </Show>
      </div>

      <div id={`${id}-presets`} hidden={props.activeTab !== "presets"}>
        <Show when={visited.presets && presetsView.available()}>
          <presetsView.Content>
            {() => (
              <Suspense fallback={<p role="status">{language.t("common.loading")}</p>}>
                <AssistantPresetsWorkbench
                  context={props.context}
                  directory={props.directory}
                  active={props.activeTab === "presets"}
                  canUse={props.canUsePreset}
                  promptAssetsAvailable={promptAssets.available()}
                  skillAssetsAvailable={skillAssets.available()}
                  onUsePreset={props.onUsePreset}
                />
              </Suspense>
            )}
          </presetsView.Content>
        </Show>
      </div>

      <div id={`${id}-notebook`} hidden={props.activeTab !== "notebook"}>
        <Show when={visited.notebook && notebookView.available()}>
          <notebookView.Content>
            {() => (
              <Suspense fallback={<p role="status">{language.t("common.loading")}</p>}>
                <NotebookWorkbench
                  context={props.context}
                  directory={props.directory}
                  active
                  onCopied={() => knowledge?.refresh()}
                  onView={(entry) => {
                    props.selectTab("knowledge")

                    if (knowledge) return knowledge.view(entry)
                    pendingEntry = entry
                  }}
                />
              </Suspense>
            )}
          </notebookView.Content>
        </Show>
      </div>

      <div id={`${id}-knowledge`} hidden={props.activeTab !== "knowledge"}>
        <Show when={visited.knowledge && kbView.available()}>
          <kbView.Content>
            {() => (
              <Suspense fallback={<p role="status">{language.t("common.loading")}</p>}>
                <KBWorkbench
                  context={props.context}
                  active
                  bind={(shelf) => {
                    knowledge = shelf

                    if (!shelf || !pendingEntry) return
                    shelf.view(pendingEntry)
                    pendingEntry = undefined
                  }}
                />
              </Suspense>
            )}
          </kbView.Content>
        </Show>
      </div>

      <div id={`${id}-memory`} hidden={props.activeTab !== "memory"}>
        <Show when={visited.memory && memoryView.available()}>
          <memoryView.Content>
            {() => (
              <Suspense fallback={<p role="status">{language.t("common.loading")}</p>}>
                <MemoryInspector context={props.context} active openSource={props.openSource} />
              </Suspense>
            )}
          </memoryView.Content>
        </Show>
      </div>
    </div>
  )
}
