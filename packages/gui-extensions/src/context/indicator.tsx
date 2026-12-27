import { Show, createMemo, createUniqueId, type ComponentProps, type JSX } from "solid-js"
import { ProgressCircle } from "@omnixa/ui/progress-circle"
import { IconButton } from "@omnixa/ui/icon-button"
import { Button } from "@omnixa/ui/button"
import { useSessionControlsExpanded } from "@omnixa/session-ui/context/controls"
import { Tooltip } from "@omnixa/ui/tooltip"
import { useI18n } from "@omnixa/ui/context/i18n"
import { useExtension, type MountedSession } from "../sdk"
import { catalogModel, syncCatalog } from "./catalog"
import { collectChildSessionIDs, sessionContextUsage, sessionWindowMetrics } from "./usage"
import { createSessionContextFormatter } from "./format"

function ContextTooltipRow(props: { name: JSX.Element; value: JSX.Element }) {
  return (
    <div class="flex min-w-0 items-center gap-4">
      <span class="shrink-0 text-v2-text-text-muted">{props.name}</span>
      <span class="ml-auto min-w-0 truncate text-right text-v2-text-text-base">{props.value}</span>
    </div>
  )
}

function ActiveSubagentsPill(props: { session: MountedSession; onOpenSubagents?: (session: MountedSession) => void }) {
  const ctx = useExtension()
  const layout = ctx.layout

  const state = createMemo(() => {
    const sessionID = props.session.id

    if (!sessionID) return { count: 0, complete: false }

    const data = props.session.server.data
    const members = collectChildSessionIDs(data, sessionID)

    let count = 0

    for (const id of members) {
      if (data.session.status(id) === "running") count += 1
    }

    return { count, complete: data.session.familyComplete(sessionID) }
  })

  const label = createMemo(() => {
    const { count, complete } = state()

    return ctx.plural(complete ? "footer.activeSubagents" : "footer.knownActiveSubagents", count)
  })

  return (
    <Show when={state().count > 0 && !layout.narrow()}>
      <Button
        type="button"
        variant="ghost-muted"
        size="small"
        onClick={() => props.onOpenSubagents?.(props.session)}
        aria-label={`${label()} — ${ctx.t("footer.openSubagents")}`}
        class="h-6 min-w-0 shrink-0 whitespace-nowrap rounded-full px-2 text-12-regular tabular-nums"
      >
        <span class="inline-block size-1.5 rounded-full bg-v2-accent-accent-pink" aria-hidden="true" />
        <span class="truncate">{label()}</span>
      </Button>
    </Show>
  )
}

export function SessionContextUsage(props: {
  session: MountedSession
  variant?: "button" | "indicator"
  placement?: ComponentProps<typeof Tooltip>["placement"]
  onOpenSubagents?: (session: MountedSession) => void
}) {
  const ctx = useExtension()
  const layout = ctx.layout
  const i18n = useI18n()
  const expanded = useSessionControlsExpanded()
  const summaryID = createUniqueId()

  const variant = createMemo(() => props.variant ?? "button")

  const messages = createMemo(() =>
    props.session.id ? props.session.server.data.session.message.list(props.session.id) : [],
  )

  const currentUsage = createMemo(() => sessionContextUsage(messages()))
  syncCatalog(
    () => props.session,
    undefined,
    () => currentUsage()?.attempt,
  )

  const info = createMemo(() =>
    props.session.id ? props.session.server.data.session.get(props.session.id) : undefined,
  )

  const cachedReuseRate = createMemo(() => {
    const id = props.session.id

    if (!id) return undefined

    return props.session.server.data.session.cache.get(id)?.telemetry?.cache.reuseRate
  })

  const usd = createMemo(
    () =>
      new Intl.NumberFormat(i18n.locale(), {
        style: "currency",
        currency: "USD",
      }),
  )

  const context = createMemo(() => {
    const current = currentUsage()

    if (!current) return
    const model = catalogModel(props.session, current.model, current.attempt)?.model
    const metrics = sessionWindowMetrics(current, model?.limit.context)
    const reuse = cachedReuseRate() ?? current.reuseRate

    return {
      total: current.total,
      usage: metrics.percent,
      reuseRate: reuse !== undefined ? Math.round(reuse) : undefined,
    }
  })

  const formatter = createMemo(() => createSessionContextFormatter(i18n.locale()))
  const percent = () => formatter().percent(context()?.usage)

  const reusePercent = () => {
    const rate = context()?.reuseRate

    return rate !== undefined ? formatter().percent(rate) : undefined
  }

  const cost = createMemo(() => {
    const value = info()?.cost

    return value === undefined ? "—" : usd().format(value)
  })

  const openContext = () => {
    if (!props.session.id) return

    if (layout.narrow()) {
      layout.open(`${ctx.id}:main`, props.session)

      return
    }

    layout.toggle(`${ctx.id}:main`, props.session)
  }

  const circle = () => (
    <div class="flex items-center justify-center">
      <ProgressCircle
        appearance="indicator"
        size={16}
        strokeWidth={2}
        percentage={context()?.usage ?? 0}
        style={{
          "--progress-circle-background": "var(--v2-background-bg-layer-04, var(--border-weak-base))",
          "--progress-circle-background-overlay": "var(--v2-overlay-simple-overlay-pressed, transparent)",
          "--progress-circle-progress": "var(--v2-icon-icon-base, var(--icon-base))",
        }}
      />
    </div>
  )

  const compactCircle = () => (
    <span class="inline-flex items-center justify-center" aria-hidden="true">
      <ProgressCircle appearance="compact" percentage={context()?.usage ?? 0} />
    </span>
  )

  const tooltipValue = () => (
    <div class="flex w-[144px] flex-col gap-2">
      <ContextTooltipRow name={ctx.t("usage.cost")} value={cost()} />
      <ContextTooltipRow name={ctx.t("usage.usage")} value={percent()} />
      <Show when={reusePercent()}>
        {(rate) => <ContextTooltipRow name={ctx.t("footer.cacheReuse")} value={rate()} />}
      </Show>
      <ContextTooltipRow name={ctx.t("usage.tokens")} value={formatter().number(context()?.total)} />
    </div>
  )

  return (
    <Show when={props.session.id}>
      <div class="inline-flex min-w-0 items-center gap-1">
        <Show when={variant() === "button"}>
          <ActiveSubagentsPill session={props.session} onOpenSubagents={props.onOpenSubagents} />
        </Show>
        <Tooltip value={tooltipValue()} placement={expanded() ? "top" : (props.placement ?? "top")} shift={-8}>
          <Show
            when={variant() === "indicator"}
            fallback={
              <Show
                when={expanded()}
                fallback={
                  <IconButton
                    type="button"
                    variant="ghost-muted"
                    size="large"
                    icon={compactCircle()}
                    onClick={openContext}
                    aria-label={ctx.t("usage.view")}
                  />
                }
              >
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="small"
                  onClick={openContext}
                  aria-label={ctx.t("usage.view")}
                  aria-describedby={summaryID}
                  class="flex h-6 min-w-0 items-center gap-1.5 whitespace-nowrap px-1.5 text-13-regular leading-[var(--line-height-compact,1.35)] tabular-nums"
                >
                  <span id={summaryID} class={layout.narrow() ? "hidden" : "contents"}>
                    <span class="inline-flex items-center gap-1">
                      {compactCircle()}
                      <span>
                        {ctx.t("usage.usage")} {percent()}
                      </span>
                    </span>
                    <Show when={reusePercent()}>
                      {(rate) => (
                        <span class={layout.narrow() ? undefined : "hidden xl:inline text-v2-text-text-muted"}>
                          {ctx.t("footer.cacheReuse")} {rate()}
                        </span>
                      )}
                    </Show>
                    <span>
                      {ctx.t("usage.cost")} {cost()}
                    </span>
                  </span>
                  <Show when={layout.narrow()}>
                    <span class="inline-flex items-center gap-1" aria-hidden="true">
                      {compactCircle()}
                      {percent()}
                    </span>
                  </Show>
                </Button>
              </Show>
            }
          >
            <div class="p-1">{circle()}</div>
          </Show>
        </Tooltip>
      </div>
    </Show>
  )
}
