import { Popover } from "@kobalte/core/popover"
import { useSessionControlsExpanded } from "@omnixa/session-ui/context/controls"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { Keybind } from "@omnixa/ui/keybind"
import { Tooltip } from "@omnixa/ui/tooltip"
import { createMemo, onCleanup, Show, Suspense, type Component, type ParentProps } from "solid-js"
import { createStore } from "solid-js/store"
import {
  bindExtension,
  Command,
  createKeyed,
  createVisitState,
  useExtension,
  type MountedSession,
  type SessionHeaderEnvironment,
  type SessionScreen,
} from "../sdk"
import type Details from "./index"
import type { Disclosure, DetailsPanelProps } from "./panel"

/** The session details contribution of one timeline header or hosted footer environment dialog. */
export function DetailsHeader(props: {
  session: MountedSession
  screen: SessionScreen
  active: boolean
  environment?: SessionHeaderEnvironment
  panel: Component<DetailsPanelProps>
  disclosure: Disclosure
}) {
  const ctx = useExtension<typeof Details>()
  const changes = ctx.uses.changes
  const Panel = props.panel
  // Cached timelines stay mounted while hidden; routing away from the session closes its details.
  const [localOpen, setLocalOpen] = createVisitState(false)
  const [store, setStore] = createStore({ dismissed: false })
  const project = createMemo(() => props.session.project)

  const open = () => (props.environment ? props.environment.open : localOpen())

  const setOpen = (next: boolean) => {
    if (props.environment) {
      props.environment.setOpen(next)

      return
    }

    setLocalOpen(next)
  }

  // Register details.toggle while active even before the environment popover is opened.
  ctx.add(Command, (): Command | undefined =>
    props.active && project()
      ? {
          id: "toggle",
          title: ctx.t("command.toggle"),
          group: ctx.t("command.category.view"),
          section: "session",
          bind: "mod+shift+y",
          run: () => setOpen(!open()),
        }
      : undefined,
  )

  // Review is optional: the changes row offers it only while the review extension is active.
  const review = createMemo(() => {
    const live = changes()

    if (live.status !== "active") return

    return {
      details: () => live.value.details(props.session),
      open: () => {
        setOpen(false)
        live.value.open(props.session)
      },
    }
  })

  // The changes row loads the session directory's changes only while the details show.
  createKeyed(changes, (service) =>
    createKeyed(
      () => open() && props.screen,
      (screen) => onCleanup(service.watch(screen, "details")),
    ),
  )

  const panelContent = (current: NonNullable<ReturnType<typeof project>>) => (
    <Suspense>
      <Panel
        session={props.session}
        shown={open()}
        project={current}
        diffs={current.vcs ? review()?.details()?.data : []}
        changeLoad={current.vcs ? review()?.details() : undefined}
        moveDismissed={store.dismissed}
        onMoveDismiss={() => setStore("dismissed", true)}
        onReview={review()?.open}
        disclosure={props.disclosure}
      />
    </Suspense>
  )

  // Bind to this extension's context so rendering directly inside the host popover tree keeps `useExtension()` intact.
  const BoundEnvironmentBody = bindExtension(() => (
    <Show when={project()}>
      {(current) => (
        <section aria-label={ctx.t("title")} class="w-full">
          {panelContent(current())}
        </section>
      )}
    </Show>
  ))

  createKeyed(
    () => (props.active ? props.environment : undefined),
    (env) => onCleanup(env.attach(() => <BoundEnvironmentBody />)),
  )

  return (
    <Show when={!props.environment && project() ? project() : undefined}>
      {(current) => (
        <DetailsPopover open={open()} onOpenChange={setOpen}>
          {panelContent(current())}
        </DetailsPopover>
      )}
    </Show>
  )
}

function DetailsPopover(props: ParentProps<{ open: boolean; onOpenChange: (open: boolean) => void }>) {
  const expanded = useSessionControlsExpanded()
  const ctx = useExtension()
  const keybinds = ctx.keybinds
  const keybind = () => [...keybinds.keybind(`${ctx.id}.toggle`)]

  return (
    <Popover
      open={props.open}
      placement={expanded() ? "top-end" : "bottom-end"}
      gutter={8}
      overflowPadding={16}
      onOpenChange={props.onOpenChange}
    >
      {/* Match the button's vertical bounds; the 8px gutter plus 4px content padding gives a 12px card gap. */}
      <Show when={!expanded()}>
        <Popover.Anchor class="pointer-events-none absolute end-3 top-2.5 h-7 w-0" aria-hidden="true" />
      </Show>
      <Tooltip
        placement={expanded() ? "top" : "bottom"}
        value={
          <>
            {ctx.t("tooltip")}
            <Show when={keybind().length > 0}>
              <Keybind keys={keybind()} variant="neutral" />
            </Show>
          </>
        }
      >
        <Popover.Trigger
          as={IconButton}
          icon={<Icon name="window-analytics" />}
          variant="ghost-muted"
          size="large"
          state={props.open ? "pressed" : undefined}
          aria-label={ctx.t("title")}
          aria-expanded={props.open}
        />
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          class="session-summary-popover z-50 max-h-[calc(100dvh-96px)] overflow-y-auto border-0 bg-transparent p-1 outline-none"
          aria-label={ctx.t("title")}
        >
          {props.children}
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  )
}
