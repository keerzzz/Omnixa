import { lazy, Show, Suspense } from "solid-js"
import {
  Command,
  createKeyed,
  MenuItem,
  Panel,
  Style,
  usePanel,
  WorkspaceView,
  type PanelTab,
  type Setup,
} from "../sdk"
import type definition from "./index"
import css from "./panel.css?inline"
import { CustomWorkshop, type AutoOpenTracker } from "./workshop"

const setup: Setup<typeof definition> = (ctx) => {
  const WorkshopPanel = lazy(() => import("./panel"))
  ctx.add(Style, css)
  ctx.add(WorkspaceView, {
    kind: "custom-workshop",
    render: (input) => input.content(),
  })

  const tab: PanelTab = {
    id: "builder",
    get title() {
      return ctx.t("panel.title")
    },
    draggable: false,
    closable: "compact",
    dom: { tab: "session-side-panel-custom-workshop-tab", panel: "custom-workshop-panel" },
  }

  function openWorkshop() {
    const session = ctx.sessions.current()

    if (!session || !ctx.screen.current()) return
    ctx.stores.ui(session).update((draft) => {
      draft.dismissed = false
    })
    ctx.layout.open(`${ctx.id}:builder`, session, { tab: "select" })
  }

  const available = () => {
    const session = ctx.sessions.current()

    if (!session || !ctx.screen.current()) return false
    const info = session.server.data.session.get(session.id)

    if (info?.mode === "chat") return true
    const messages = session.server.data.session.message.list(session.id)
    const pendingIDs = new Set(session.server.data.session.input.list(session.id))

    return CustomWorkshop.isExplicitBuildSession(messages, pendingIDs)
  }

  // The host changes SessionRef on a new visit or move; disposing this keyed owner releases its message sets.
  createKeyed(
    () => {
      const session = ctx.sessions.current()

      if (!session || !ctx.screen.current()) return undefined

      return { session, attempt: session.server.attempt }
    },
    ({ session }) => {
      let tracker: AutoOpenTracker | undefined
      createKeyed(
        () => {
          const messages = session.server.data.session.message.list(session.id)

          if (!messages.length) return undefined

          const summary = CustomWorkshop.summarizeWorkshop(
            messages,
            new Set(session.server.data.session.input.list(session.id)),
          )

          const ids = messages.map((message) => message.id)

          return {
            summary,
            ids,
            stamp: `${summary.explicitBuild}\n${ids.length}:${ids[0]}:${ids.at(-1)}\n${summary.proposalKeys.join(",")}`,
          }
        },
        ({ summary, ids }) => {
          const observed = CustomWorkshop.recordObservedProposals(tracker, ids, summary.proposals)
          tracker = observed.tracker

          if (!observed.freshLiveKeys.length || !summary.explicitBuild || ctx.layout.narrow()) return
          const ui = ctx.stores.ui(session)

          if (ui.ready() && !ui.value?.dismissed) ctx.layout.open(`${ctx.id}:builder`, session, { tab: "select" })
        },
        { equals: (previous, next) => previous.stamp === next.stamp },
      )
    },
    { equals: (previous, next) => previous.session === next.session && previous.attempt === next.attempt },
  )

  const menu: MenuItem = {
    menu: "session.panel",
    id: "builder",
    get title() {
      return ctx.t("command.title")
    },
    order: 44,
    icon: "brain",
    keybind: `${ctx.id}.open`,
    run: openWorkshop,
  }

  ctx.add(MenuItem, () => (available() ? menu : undefined))
  ctx.add(
    Command,
    (): Command => ({
      id: "open",
      title: ctx.t("command.title"),
      description: ctx.t("command.description"),
      group: ctx.t("command.group"),
      section: "session",
      enabled: available(),
      run: openWorkshop,
    }),
  )

  ctx.add(Panel, {
    id: "builder",
    region: "side",
    mobile: { title: ctx.t("panel.title"), order: 44, kind: "menu", icon: "brain" },
    list: (input) => (input.open.includes("builder") ? [tab] : []),
    close(input) {
      ctx.stores.ui(input.session).update((draft) => {
        draft.dismissed = true
      })
    },
    render: (props) => {
      const frame = usePanel()

      return (
        <Show when={frame.visible()}>
          <Suspense fallback={<p role="status">{ctx.t("panel.loading")}</p>}>
            <WorkshopPanel {...props} />
          </Suspense>
        </Show>
      )
    },
  })
}

export default setup
