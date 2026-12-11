import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { showToast } from "@omnixa/ui/toast"
import {
  batch,
  createMemo,
  createRoot,
  createSignal,
  For,
  getOwner,
  lazy,
  onCleanup,
  Show,
  Suspense,
  untrack,
} from "solid-js"
import { createStore } from "solid-js/store"
import type { FileDiffInfo } from "@omnixa/client/promise"
import {
  Command,
  createKeyed,
  LinkHandler,
  MenuItem,
  Panel,
  SettingsPage,
  Slot,
  usePanel,
  type PanelTab,
  type SessionScreen,
  type SessionRef,
  type MountedSession,
  type Setup,
  onIdle,
} from "../sdk"
import { Changes, type ChangeKind } from "./contract"
import { candidateDiffKeys, deliveryPlacement, summarizeEditedFiles, toDiffKey } from "./delivery"
import type Review from "./index"
import { createReviewModel, type Demand, type ReviewModel } from "./model"

const TAB = "changes"

const KEY = `review:${TAB}`

const setup: Setup<typeof Review> = (ctx) => {
  const owner = getOwner()
  const sessions = ctx.sessions
  const layout = ctx.layout
  const diff = ctx.stores.diff
  const panel = ctx.stores.panel
  const visible = () => ctx.stores.display.value.visible

  const showHidden = () => {
    showToast({
      title: ctx.t("settings.display.hidden"),
      actions: [{ label: ctx.t("settings.display.restore"), onClick: () => ctx.layout.settings("general") }],
    })
  }

  const DisplayRow = lazy(() => import("./display"))
  onCleanup(onIdle(() => void DisplayRow.preload()))
  ctx.add(SettingsPage, {
    id: "display",
    page: "general",
    section: "general",
    get title() {
      return ctx.t("settings.display.title")
    },
    get entries() {
      return [
        { id: "settings-review-display", title: ctx.t("settings.display.title"), keywords: "review sidebar panel" },
      ]
    },
    render: () => (
      <Suspense>
        <DisplayRow />
      </Suspense>
    ),
  })

  // Who shows a screen's changes: the review render, the file tree, and file tabs. Keyed by the session screen, which
  // stays while it routes another session, so a session switch keeps the demand.
  const demands = new WeakMap<SessionScreen, ReturnType<typeof createStore<Demand>>>()

  const demand = (screen: SessionScreen) => {
    const existing = demands.get(screen)

    if (existing) return existing

    const created = createStore<Demand>({ tree: 0, files: 0, panel: 0, details: 0 })

    demands.set(screen, created)

    return created
  }

  // Views receive their screen before the public attachment is published, so initial render effects can watch it.
  const watch = (screen: SessionScreen, source: keyof Demand) => {
    const set = demand(screen)[1]

    set(source, (count) => count + 1)

    return () => set(source, (count) => Math.max(0, count - 1))
  }

  // One review model per session screen, like the review the screen created before extensions, created once the
  // screen routes a session. It follows the routed session, a new object on each switch, through `view`.
  const [entry, setEntry] = createSignal<{ screen: SessionScreen; model: ReviewModel; dispose: () => void }>()

  createKeyed(
    ctx.screen.current,
    (screen) => {
      const current = untrack(entry)
      const initial = untrack(sessions.current)

      if (current?.screen === screen || !initial) return

      current?.dispose()
      setEntry(
        createRoot((dispose) => {
          // The routed session of this screen; the last one stays while none is routed for a moment.
          const view = createMemo<MountedSession>(
            (last) => (ctx.screen.current() === screen ? sessions.current() : undefined) ?? last,
            initial,
          )

          return { screen, model: createReviewModel({ ctx, screen, view, demand: demand(screen)[0] }), dispose }
        }, owner),
      )
    },
    {
      // A screen that unmounts and remounts in one update keeps its model.
      otherwise: () => {
        const current = untrack(entry)

        queueMicrotask(() => {
          if (sessions.current() || untrack(entry) !== current) return

          current?.dispose()
          setEntry(undefined)
        })
      },
    },
  )
  onCleanup(() => untrack(entry)?.dispose())

  const modelFor = (session: SessionRef) => {
    const model = entry()?.model

    return model && model.view().key === session.key ? model : undefined
  }

  const count = () => entry()?.model.count() ?? 0

  // One tab object for every session, so a session switch never renders its trigger again.
  const tab: PanelTab = {
    id: TAB,
    get title() {
      return count() > 0 ? ctx.plural("tab.count", count()) : ctx.t("tab.title")
    },
    draggable: false,
    closable: "hover",
    // Without focusable content the panel itself joins the tab order.
    get tabbable() {
      return !(count() > 0 || layout.sidebar.opened())
    },
    fallback: true,
    dom: { tab: "session-side-panel-review-tab", panel: "session-side-panel-review-tabpanel" },
  }

  // A formerly pinned tab could retain selection without membership in the stored strip.
  const restoringTab: PanelTab = {
    id: TAB,
    get title() {
      return tab.title
    },
    hidden: true,
    pinned: true,
    fallback: false,
    dom: tab.dom,
  }

  const ReviewPanel = lazy(() => import("./panel"))
  const MobileReview = lazy(() => import("./mobile"))

  onCleanup(onIdle(() => void (layout.narrow() ? MobileReview : ReviewPanel).preload()))

  createKeyed(visible, () => {
    const available = () => {
      const session = sessions.current()

      if (!session?.project) return false

      return (
        !layout.narrow() ||
        session.server.data.session.get(session.id)?.mode === "coding" ||
        (modelFor(session)?.count() ?? 0) > 0
      )
    }

    const open = () => {
      const session = sessions.current()

      if (!session || !available()) return

      layout.open(KEY, session)
    }

    ctx.add(
      Command,
      (): Command => ({
        id: "open",
        title: ctx.t("tab.title"),
        section: "session",
        bind: "mod+alt+r",
        enabled: available(),
        run: open,
      }),
    )
    ctx.add(MenuItem, (): MenuItem | undefined => {
      const session = sessions.current()

      if (!session || !available()) return

      return {
        id: "open",
        menu: "session.panel",
        title: ctx.t("tab.title"),
        icon: "review",
        keybind: "review.open",
        order: 40,
        run: open,
      }
    })
    ctx.add(Slot, {
      at: "session.header",
      order: 5,
      render(input) {
        const summary = createMemo(() => {
          if (layout.narrow() || !input.session.project?.vcs) return undefined
          const model = modelFor(input.session)

          if (!model || !model.ready()) return undefined
          const diffs = model.diffs()

          if (diffs.length === 0) return undefined
          let additions = 0
          let deletions = 0

          for (const diff of diffs) {
            additions += diff.additions
            deletions += diff.deletions
          }

          return { files: diffs.length, additions, deletions }
        })

        return (
          <Show when={summary()}>
            {(value) => (
              <Button
                type="button"
                size="small"
                variant="ghost-muted"
                onClick={() => layout.open(KEY, input.session)}
                aria-label={`${ctx.plural("tab.count", value().files)} (+${value().additions} −${value().deletions})`}
                class="hidden lg:inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-12-regular tabular-nums"
              >
                <Icon name="review" size="small" />
                <span>{ctx.plural("tab.count", value().files)}</span>
                <span class="text-v2-state-fg-success">+{value().additions}</span>
                <span class="text-v2-state-fg-danger">−{value().deletions}</span>
              </Button>
            )}
          </Show>
        )
      },
    })
    ctx.add(Slot, {
      at: "session.response.delivery",
      order: 10,
      render(input) {
        const [expanded, setExpanded] = createSignal(false)

        const summary = createMemo(() => {
          if (!input.active || !input.completed || input.source.key !== input.session.key || !input.source.project)
            return { hasEdits: false, files: [], placement: undefined }

          const placement = deliveryPlacement(input.source, input.assistantMessages[0]?.id)

          return { ...summarizeEditedFiles(input.assistantMessages, placement?.directory), placement }
        })

        const singleFile = createMemo(() => (summary().files.length === 1 ? summary().files[0] : undefined))

        const openDelivery = (file?: string, overview = false) => {
          const placement = summary().placement

          const keys =
            !file || !placement
              ? []
              : placement.exactRoot
                ? [toDiffKey(file, { sessionDirectory: placement.directory, diffRoot: placement.exactRoot })]
                : candidateDiffKeys(file, { sessionDirectory: placement.directory, diffRoots: placement.roots })

          batch(() => {
            layout.open(KEY, input.source)
            reveals.forEach((listener) => listener())
            modelFor(input.source)?.focusDeliveryTarget({
              userMessageID: input.userMessageID,
              file: file ? { file, keys } : undefined,
              historical: !input.latest || !placement || placement.moved,
              snapshots: placement?.snapshots ?? false,
              overview,
            })
          })
        }

        return (
          <Show when={summary().hasEdits}>
            <div
              data-component="review-delivery-summary"
              class="flex min-w-0 flex-1 basis-[260px] flex-col rounded-[6px] border border-v2-border-border-base bg-v2-background-bg-layer-01 px-2.5 py-1.5 text-[12px] text-v2-text-text-base"
            >
              <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <div class="flex min-w-0 flex-1 items-center gap-1.5">
                  <Icon name="review" size="small" class="shrink-0 text-v2-icon-icon-muted" />
                  <span data-slot="review-delivery-count" class="shrink-0 font-medium text-v2-text-text-base">
                    {summary().files.length > 0
                      ? ctx.plural("delivery.changed", summary().files.length)
                      : ctx.t("delivery.changedFallback")}
                  </span>
                  <Show when={singleFile()}>
                    {(single) => (
                      <button
                        type="button"
                        data-slot="review-delivery-file"
                        title={single().path}
                        class="min-w-0 truncate rounded-[4px] px-1.5 py-0.5 font-mono text-[12px] text-v2-text-text-muted transition-colors hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-v2-border-border-inverse"
                        onClick={() => openDelivery(single().path)}
                      >
                        <Show when={single().dir}>
                          <span class="text-v2-text-text-muted">{single().dir}</span>
                        </Show>
                        <span class="text-v2-text-text-base">{single().name}</span>
                      </button>
                    )}
                  </Show>
                  <Show when={summary().files.length > 1}>
                    <button
                      type="button"
                      data-slot="review-delivery-toggle"
                      aria-expanded={expanded()}
                      class="inline-flex shrink-0 items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[12px] text-v2-text-text-muted transition-colors hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-v2-border-border-inverse"
                      onClick={() => setExpanded((open) => !open)}
                    >
                      <span>{ctx.t(expanded() ? "delivery.collapseFiles" : "delivery.expandFiles")}</span>
                      <Icon name={expanded() ? "chevron-down" : "chevron-right"} size="small" />
                    </button>
                  </Show>
                </div>
                <Button
                  size="small"
                  variant="ghost"
                  data-slot="review-delivery-open"
                  onClick={() => openDelivery(summary().files[0]?.path, summary().files.length > 1)}
                >
                  <span>{ctx.t("delivery.viewDiff")}</span>
                </Button>
              </div>
              <Show when={summary().files.length > 1 && expanded()}>
                <ul
                  data-slot="review-delivery-files"
                  class="mt-1.5 flex flex-col gap-0.5 border-t border-v2-border-border-base pt-1.5"
                >
                  <For each={summary().files}>
                    {(file) => (
                      <li class="min-w-0">
                        <button
                          type="button"
                          data-slot="review-delivery-file"
                          title={file.path}
                          class="flex w-full min-w-0 items-center rounded-[4px] px-1.5 py-0.5 text-left font-mono text-[12px] transition-colors hover:bg-v2-overlay-simple-overlay-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-v2-border-border-inverse"
                          onClick={() => openDelivery(file.path)}
                        >
                          <span class="truncate">
                            <Show when={file.dir}>
                              <span class="text-v2-text-text-muted">{file.dir}</span>
                            </Show>
                            <span class="text-v2-text-text-base">{file.name}</span>
                          </span>
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </div>
          </Show>
        )
      },
    })
    ctx.add(Panel, {
      id: "main",
      region: "side",
      // The split diff needs the wider session minimum while the side region is open.
      get wide() {
        return diff.value.diffStyle === "split"
      },
      legacy: { review: TAB },
      mobile: {
        get title() {
          return ctx.plural("mobile.title", 0)
        },
        order: 10,
        kind: "tab",
      },
      list: (input) =>
        !layout.narrow() && input.session.project ? [input.open.includes(TAB) ? tab : restoringTab] : [],
      focus: (input) => {
        if (input.tab === restoringTab) layout.open(KEY, input.session, { tab: "append" })
      },
      render: (props) => {
        const frame = usePanel()

        // A server switch mounts a new screen before the owned model effect runs. Never render the old screen's model.
        const model = () => {
          const current = entry()

          return current?.screen === props.screen ? current.model : undefined
        }

        return (
          <Show when={model()} keyed>
            {(model) => {
              createKeyed(frame.visible, () => onCleanup(watch(props.screen, "panel")))

              return (
                <Show
                  when={frame.placement() === "mobile"}
                  fallback={
                    <div class="flex flex-col h-full overflow-hidden bg-v2-background-bg-base contain-strict">
                      <Show when={model.panelRendered()}>
                        <Suspense>
                          <ReviewPanel
                            review={model}
                            session={props.session}
                            diffStyle={diff.value.diffStyle}
                            onDiffStyleChange={(style) =>
                              diff.update((draft) => {
                                draft.diffStyle = style
                              })
                            }
                            expandMode={panel.value.expandMode}
                            onExpandModeChange={(mode) =>
                              panel.update((draft) => {
                                draft.expandMode = mode
                              })
                            }
                          />
                        </Suspense>
                      </Show>
                    </div>
                  }
                >
                  <Suspense>
                    <MobileReview review={model} session={props.session} />
                  </Suspense>
                </Show>
              )
            }}
          </Show>
        )
      },
    })
  })

  const reveals = new Set<() => void>()

  // A review comment in the composer reveals its diff.
  ctx.add(LinkHandler, {
    priority: 1,
    match: (link) => link.origin === "review",
    open(link) {
      const session = sessions.current()

      if (!session || (link.session && link.session.key !== session.key)) return

      if (!visible()) return showHidden()
      batch(() => {
        // Narrow screens keep their view, as they did before extensions.
        if (!layout.narrow() && session.project) layout.open(KEY, session)

        reveals.forEach((listener) => listener())
        modelFor(session)?.focusFile(link.href)
      })
    },
  })

  const WrapLinesRow = lazy(() => import("./settings"))
  // Settings rows are small; load them while idle so settings opens without a blank row.
  onCleanup(onIdle(() => void WrapLinesRow.preload()))

  // The narrow-screen diff wrap toggle, in its place in the host's General section.
  ctx.add(SettingsPage, {
    id: "mobile-diff",
    page: "general",
    section: "general",
    get title() {
      return ctx.t("settings.wrapLines.title")
    },
    get entries() {
      return [
        { id: "settings-mobile-diff-wrap", title: ctx.t("settings.wrapLines.title"), keywords: "diff wrap lines" },
      ]
    },
    render: () => (
      <Suspense>
        <WrapLinesRow />
      </Suspense>
    ),
  })

  const none: readonly FileDiffInfo[] = []
  const noKinds: ReadonlyMap<string, ChangeKind> = new Map()

  ctx.provide(Changes, {
    diffs: (session) => modelFor(session)?.diffs() ?? none,
    ready: (session) => modelFor(session)?.ready() ?? false,
    kinds: (session) => modelFor(session)?.kinds() ?? noKinds,
    active: (session) => modelFor(session)?.activeFile(),
    details: (session) => modelFor(session)?.details(),
    focus(session, path) {
      if (!visible()) return ctx.links.open({ href: path, session, origin: "file", exact: true })
      modelFor(session)?.focusFile(path)
    },
    open(session) {
      if (!visible()) return showHidden()

      layout.open(KEY, session)
    },
    watch,
    onReveal(listener) {
      reveals.add(listener)

      return () => {
        reveals.delete(listener)
      }
    },
  })
}

export default setup
