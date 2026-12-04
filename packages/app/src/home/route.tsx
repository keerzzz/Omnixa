import { ScrollView } from "@omnixa/ui/scroll-view"
import { createMediaQuery } from "@solid-primitives/media"
import { createUniqueId, For, Show, Suspense, lazy, type JSX } from "solid-js"
import { Schema } from "effect"
import { createStore } from "solid-js/store"
import { Button } from "@omnixa/ui/button"
import { ServerScope } from "@/runtime/server/scope"
import type { ServerCtx } from "@/runtime/server/runtime"
import { Persistence } from "@/runtime/persistence/schema"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { useLanguage } from "@/runtime/i18n/language"
import { useWorkspaceView } from "@/runtime/extension/render"
import type { KnowledgeShelf } from "./kb-workbench"
import { AgentHub } from "./agent-hub"
import { CustomComposition } from "./custom-composition"
import { createHomeController } from "./model"
import { createHomeProjectsController } from "./projects/controller"
import { HomeProjects } from "./projects/region"
import { createHomeScrollController } from "./scroll"
import { createHomeSessionSearchController } from "./sessions/search"
import { createHomeSessionsController } from "./sessions/controller"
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

const WorkWorkbench = lazy(async () => {
  const { WorkWorkbench } = await import("./work/workbench")

  return { default: WorkWorkbench }
})

export function Home() {
  const mobile = createMediaQuery("(max-width: 767px)")
  const home = createHomeController()
  const projects = createHomeProjectsController(home)
  const sessions = createHomeSessionsController(home)
  const search = createHomeSessionSearchController(home, sessions)
  const scroll = createHomeScrollController(sessions.data.groups)
  const language = useLanguage()
  const workbench = useWorkspaceView("work")
  const [consumers, setConsumers] = createStore({ memory: false, hub: false })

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
        thumbContainer={home.mode.current() === "assistant" ? undefined : scroll.viewport.thumbTrack()}
        thumbHoverTarget={home.mode.current() === "assistant" ? undefined : scroll.viewport.hoverTarget()}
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
                <HomeSessions sessions={sessions} search={search} scroll={scroll} />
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
                <>
                  <div class="flex flex-wrap gap-2 py-2">
                    <Show when={home.mode.current() === undefined || home.mode.current() === "work"}>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        aria-expanded={consumers.hub}
                        onClick={() => setConsumers("hub", !consumers.hub)}
                      >
                        {language.t("home.hub.title")}
                      </Button>
                    </Show>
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
                  <Show when={home.server.focusedContext()} keyed>
                    {(context) => (
                      <>
                        <Show
                          when={consumers.hub && (home.mode.current() === undefined || home.mode.current() === "work")}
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
              <AssistantHome
                context={personalLocal() ? home.server.focusedContext() : undefined}
                directory={home.selection.value().directory}
                canCreate={sessions.session.canCreate()}
                onCreate={sessions.session.create}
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

const assistantView = Schema.Literals(["sessions", "schedule"])
const assistantTools = {
  memory: "home.memory.title",
  notebook: "home.notebook.title",
  knowledge: "home.kb.title",
  schedule: "home.schedule.title",
} as const
const assistantToolKeys = ["memory", "notebook", "knowledge", "schedule"] as const

function AssistantHome(props: {
  context?: ServerCtx
  directory?: string
  canCreate: boolean
  onCreate: () => void
  openSource: (id: string) => void
  children: JSX.Element
}) {
  const language = useLanguage()
  const [preference, setPreference] = persisted(
    Persist.global("home.assistant"),
    Persistence.struct({ view: assistantView }),
    { view: "sessions" },
  )
  const scheduleFirst = () => preference.view === "schedule"

  return (
    <>
      <div data-component="assistant-home-header">
        <div data-slot="assistant-view" role="group" aria-label={language.t("home.assistant.view")}>
          <For each={assistantView.literals}>
            {(view) => (
              <Button
                type="button"
                size="small"
                variant={preference.view === view ? "neutral" : "ghost"}
                aria-pressed={preference.view === view}
                onClick={() => setPreference("view", view)}
              >
                {language.t(`home.assistant.view.${view}`)}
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
            scheduleFirst={scheduleFirst()}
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
  scheduleFirst: boolean
  openSource: (id: string) => void
  children: JSX.Element
}) {
  const language = useLanguage()
  const notebook = useWorkspaceView("notebook")
  const id = createUniqueId()
  const [tools, setTools] = createStore({ memory: false, notebook: false, knowledge: false, schedule: false })
  let knowledge: KnowledgeShelf | undefined
  let pendingEntry: string | undefined
  let schedulePanel: HTMLDivElement | undefined

  return (
    <For each={props.scheduleFirst ? ["schedule", "sessions"] : ["sessions", "schedule"]}>
      {(section) => {
        if (section === "schedule") {
          return (
            <div id={`${id}-schedule`} ref={schedulePanel} tabIndex={-1}>
              <Show when={props.scheduleFirst || tools.schedule}>
                <Suspense fallback={<p role="status">{language.t("common.loading")}</p>}>
                  <ScheduleWorkbench context={props.context} />
                </Suspense>
              </Show>
            </div>
          )
        }
        return (
          <div class="flex min-w-0 flex-1 flex-col">
            {props.children}
            <div data-component="assistant-home-tools">
              <For each={assistantToolKeys}>
                {(tool) => (
                  <Show
                    when={
                      (tool !== "schedule" || !props.scheduleFirst) && (tool !== "notebook" || notebook.available())
                    }
                  >
                    <Button
                      type="button"
                      size="small"
                      variant={tools[tool] ? "neutral" : "outline"}
                      aria-expanded={tools[tool]}
                      aria-controls={`${id}-${tool}`}
                      onClick={() => {
                        setTools(tool, !tools[tool])
                        if (tool === "knowledge" && !tools.knowledge) pendingEntry = undefined
                        if (tool === "schedule" && tools.schedule) schedulePanel?.focus()
                      }}
                    >
                      {language.t(assistantTools[tool])}
                    </Button>
                  </Show>
                )}
              </For>
            </div>
            <div id={`${id}-memory`}>
              <Show when={tools.memory}>
                <Suspense fallback={<p role="status">{language.t("common.loading")}</p>}>
                  <MemoryInspector context={props.context} active openSource={props.openSource} />
                </Suspense>
              </Show>
            </div>
            <div id={`${id}-notebook`}>
              <Show when={tools.notebook}>
                <notebook.Content>
                  {() => (
                    <Suspense fallback={<p role="status">{language.t("common.loading")}</p>}>
                      <NotebookWorkbench
                        context={props.context}
                        directory={props.directory}
                        active
                        onCopied={() => knowledge?.refresh()}
                        onView={(entry) => {
                          if (knowledge) return knowledge.view(entry)
                          pendingEntry = entry
                          setTools("knowledge", true)
                        }}
                      />
                    </Suspense>
                  )}
                </notebook.Content>
              </Show>
            </div>
            <div id={`${id}-knowledge`}>
              <Show when={tools.knowledge}>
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
              </Show>
            </div>
          </div>
        )
      }}
    </For>
  )
}
