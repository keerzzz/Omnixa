import { createMemo, For, Show } from "solid-js"
import { Icon } from "@omnixa/ui/icon"
import { SegmentedControl, SegmentedControlItem } from "@omnixa/ui/segmented-control"
import { Tooltip } from "@omnixa/ui/tooltip"
import type { SessionDiagnosticsAttemptPoint } from "@omnixa/client/promise"
import { createVisitState, useExtension } from "../sdk"
import { attemptSeries, type TimeMode } from "./composition"
import type { createSessionContextFormatter } from "./format"

const modes = ["added", "total", "cache"] as const

export function ContextTimeline(props: {
  attempts: readonly SessionDiagnosticsAttemptPoint[]
  format: ReturnType<typeof createSessionContextFormatter>
}) {
  const ctx = useExtension()
  const [mode, setMode] = createVisitState<TimeMode>("added")
  const points = createMemo(() => attemptSeries(props.attempts, mode()))
  const title = () => ctx.t("composition.temporal." + mode() + "Title")

  const peak = createMemo(() =>
    Math.max(
      0,
      ...points()
        .filter((point) => !point.baseline)
        .map((point) => point.value),
    ),
  )

  const maximum = () => (mode() === "cache" ? 100 : Math.max(1, peak()))
  const chartY = (value: number) => 50 - (45 * value) / maximum()
  const x = (sample: number) => ((sample - 0.5) * 100) / props.attempts.length
  const rate = (value: number) => props.format.percent(Math.round(value * 100) / 100)

  const summary = () => {
    const latest = points().at(-1)

    if (!latest || latest.baseline) return undefined

    if (mode() === "added") return ctx.t("composition.temporal.peak", { value: props.format.compact(peak()) })

    return ctx.t("composition.temporal.latest", {
      value: mode() === "cache" ? rate(latest.value) : props.format.compact(latest.value),
    })
  }

  const detail = (point: ReturnType<typeof points>[number]) => {
    const value = mode() === "cache" ? rate(point.value) : props.format.number(point.value)

    return ctx.t(point.baseline ? "composition.temporal.baselineValue" : "composition.temporal.sampleValue", {
      sample: point.sample,
      value,
    })
  }

  const endpoint = (index: number) => {
    const point = points()[index]

    return (
      <span>
        {ctx.t("composition.temporal.sample", { sample: point.sample })}
        <Show when={point.attempt.inputTokens !== undefined}>
          <span class="context-time-input"> · {props.format.compact(point.attempt.inputTokens)}</span>
        </Show>
      </span>
    )
  }

  return (
    <section class="context-visual" aria-label={ctx.t("composition.temporal.label")}>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="text-13-medium text-text-strong">{title()}</h4>
        <SegmentedControl
          value={mode()}
          onChange={(value) => {
            if (value === "added" || value === "total" || value === "cache") setMode(value)
          }}
          aria-label={ctx.t("composition.temporal.modeLabel")}
        >
          <For each={modes}>
            {(item) => (
              <SegmentedControlItem value={item}>{ctx.t("composition.temporal." + item)}</SegmentedControlItem>
            )}
          </For>
        </SegmentedControl>
      </div>
      <Show
        when={points().length > 0}
        fallback={<p class="text-12-regular text-v2-text-text-muted">{ctx.t("stats.charts.empty")}</p>}
      >
        <div class="context-time-plot" role="img" aria-label={title()} data-mode={mode()}>
          <svg viewBox="0 0 100 52" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 50H100 M0 27.5H100 M0 5H100" class="context-time-grid" />
            <Show when={mode() === "total"}>
              <For each={points()}>
                {(point, index) => {
                  const previous = points()[index() - 1]

                  return (
                    <Show when={previous?.sample === point.sample - 1}>
                      <line
                        x1={x(previous.sample)}
                        y1={chartY(previous.value)}
                        x2={x(point.sample)}
                        y2={chartY(point.value)}
                        class="context-time-line"
                      />
                    </Show>
                  )
                }}
              </For>
            </Show>
          </svg>
          <div
            class="context-time-points"
            style={{ "grid-template-columns": "repeat(" + props.attempts.length + ", minmax(0, 1fr))" }}
            aria-hidden="true"
          >
            <For each={points()}>
              {(point) => {
                const attempt = point.attempt

                return (
                  <div
                    class="context-time-point"
                    style={{
                      "grid-column": point.sample,
                      "--context-point-top": (chartY(point.baseline ? 0 : point.value) / 52) * 100 + "%",
                    }}
                  >
                    <Tooltip
                      class="context-time-target"
                      placement="top"
                      value={
                        <div class="flex flex-col gap-1 tabular-nums">
                          <span>{detail(point)}</span>
                          <span>
                            {ctx.t("stats.charts.status")} · {ctx.t("stats.counts." + attempt.status)}
                          </span>
                          <span>
                            {ctx.t("stats.cache.normalizedInput")} · {props.format.number(attempt.inputTokens)}
                          </span>
                          <span>
                            {ctx.t("stats.cache.reuseRate")} ·{" "}
                            {attempt.reuseRate === undefined ? "—" : rate(attempt.reuseRate)}
                          </span>
                          <span>
                            {ctx.t("stats.charts.tpsCurve")} · {props.format.number(attempt.tps)}
                          </span>
                          <span>
                            {ctx.t("composition.temporal.ttft")} ·{" "}
                            {attempt.ttftMs === undefined ? "—" : props.format.number(attempt.ttftMs) + " ms"}
                          </span>
                        </div>
                      }
                    >
                      <span class="context-time-value" data-baseline={point.baseline} />
                    </Tooltip>
                  </div>
                )
              }}
            </For>
          </div>
        </div>
        <details>
          <summary class="context-time-axis" aria-label={ctx.t("stats.charts.tableTitle")}>
            {endpoint(0)}
            <span class="text-text-strong">{summary()}</span>
            <span>
              <Show when={points().length > 1}>{endpoint(points().length - 1)}</Show>
            </span>
            <Icon name="chevron-down" size="small" />
          </summary>
          <ol class="mt-1 text-12-regular text-text-base tabular-nums" aria-label={title()}>
            <For each={points()}>{(point) => <li>{detail(point)}</li>}</For>
          </ol>
        </details>
        <Show when={mode() === "added"}>
          <p class="text-12-regular text-v2-text-text-muted">{ctx.t("composition.temporal.baselineNote")}</p>
        </Show>
      </Show>
    </section>
  )
}
