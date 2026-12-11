import { For, Show, createMemo } from "solid-js"
import { useExtension } from "../sdk"

export type ChartAttemptPoint = {
  readonly status: string
  readonly transport?: string
  readonly ttftMs?: number
  readonly tps?: number
  readonly reuseRate?: number
}

type SegmentPoint = {
  readonly x: number
  readonly y: number
  readonly value: number
  readonly index: number
}

function buildSegments(
  points: readonly (number | undefined)[],
  width: number,
  height: number,
  padX: number,
  padY: number,
  maxY: number,
): readonly (readonly SegmentPoint[])[] {
  const segments: SegmentPoint[][] = []
  let active: SegmentPoint[] = []
  const count = points.length
  const spanX = Math.max(1, width - padX * 2)
  const spanY = Math.max(1, height - padY * 2)
  const ceiling = maxY > 0 ? maxY : 1

  for (let i = 0; i < count; i++) {
    const value = points[i]

    if (value === undefined || !Number.isFinite(value)) {
      if (active.length > 0) {
        segments.push(active)
        active = []
      }

      continue
    }

    const x = count <= 1 ? padX + spanX / 2 : padX + (i / (count - 1)) * spanX
    const ratio = Math.max(0, Math.min(1, value / ceiling))
    const y = padY + (1 - ratio) * spanY
    active.push({ x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), value, index: i })
  }

  if (active.length > 0) segments.push(active)

  return segments
}

function MetricCurve(props: {
  title: string
  values: readonly (number | undefined)[]
  maxY: number
  color: string
  formatValue: (value: number) => string
}) {
  const width = 260
  const height = 64
  const padX = 10
  const padY = 8

  const segments = createMemo(() => buildSegments(props.values, width, height, padX, padY, props.maxY))
  const validValues = createMemo(() => props.values.filter((v): v is number => v !== undefined && Number.isFinite(v)))
  const latest = createMemo(() => validValues().at(-1))

  return (
    <div data-slot="context-chart-card" class="flex min-w-0 flex-col gap-2">
      <div class="flex items-center justify-between gap-2 text-12-regular">
        <span class="text-v2-text-text-muted">{props.title}</span>
        <span class="tabular-nums text-text-strong">
          {(() => {
            const value = latest()

            return value !== undefined ? props.formatValue(value) : "—"
          })()}
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} class="h-16 w-full overflow-visible" role="img" aria-label={props.title}>
        <line
          x1={padX}
          y1={height - padY}
          x2={width - padX}
          y2={height - padY}
          stroke="var(--v2-border-border-weak, var(--border-weak-base))"
          stroke-width="1"
        />
        <For each={segments()}>
          {(segment) => (
            <>
              <Show when={segment.length > 1}>
                <polyline
                  fill="none"
                  stroke={props.color}
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  points={segment.map((pt) => `${pt.x},${pt.y}`).join(" ")}
                />
              </Show>
              <For each={segment}>{(pt) => <circle cx={pt.x} cy={pt.y} r="2.5" fill={props.color} />}</For>
            </>
          )}
        </For>
      </svg>
    </div>
  )
}

export function SessionStatsCharts(props: {
  attempts: readonly ChartAttemptPoint[]
  formatNumber: (value: number | null | undefined) => string
  formatPercent: (value: number | null | undefined) => string
}) {
  const ctx = useExtension()
  const cacheValues = createMemo(() => props.attempts.map((point) => point.reuseRate))
  const tpsValues = createMemo(() => props.attempts.map((point) => point.tps))

  const tpsMax = createMemo(() => {
    const peak = Math.max(0, ...tpsValues().filter((value): value is number => value !== undefined))

    return peak > 0 ? peak * 1.1 : 10
  })

  return (
    <section aria-label={ctx.t("stats.charts.title")} class="flex min-w-0 flex-col gap-3">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h3 class="text-13-medium text-text-strong">{ctx.t("stats.charts.title")}</h3>
        <Show when={props.attempts.length > 0}>
          <span class="text-12-regular text-v2-text-text-muted">
            {ctx.t("stats.charts.sampleCount", { count: props.attempts.length })}
          </span>
        </Show>
      </div>
      <Show
        when={props.attempts.length > 0}
        fallback={<p class="text-12-regular text-v2-text-text-muted">{ctx.t("stats.charts.empty")}</p>}
      >
        <div class="grid grid-cols-1 @[28rem]:grid-cols-2 gap-3">
          <MetricCurve
            title={ctx.t("stats.charts.cacheCurve")}
            values={cacheValues()}
            maxY={100}
            color="var(--ctx-cat-messages)"
            formatValue={(value) => props.formatPercent(Math.round(value * 10) / 10)}
          />
          <MetricCurve
            title={ctx.t("stats.charts.tpsCurve")}
            values={tpsValues()}
            maxY={tpsMax()}
            color="var(--ctx-cat-builtinTools)"
            formatValue={(value) => `${props.formatNumber(Math.round(value * 10) / 10)} tok/s`}
          />
        </div>
        <div class="overflow-x-auto rounded-md border border-border-weak-base">
          <table class="w-full text-start text-12-regular tabular-nums" aria-label={ctx.t("stats.charts.tableTitle")}>
            <thead class="border-b border-border-weak-base text-v2-text-text-muted">
              <tr>
                <th class="px-2 py-1.5 text-start font-medium">{ctx.t("stats.charts.attempt")}</th>
                <th class="px-2 py-1.5 text-start font-medium">{ctx.t("stats.charts.status")}</th>
                <th class="px-2 py-1.5 text-start font-medium">{ctx.t("stats.charts.transport")}</th>
                <th class="px-2 py-1.5 text-end font-medium">{ctx.t("stats.charts.cacheCurve")}</th>
                <th class="px-2 py-1.5 text-end font-medium">{ctx.t("stats.speed.latestTtft")}</th>
                <th class="px-2 py-1.5 text-end font-medium">{ctx.t("stats.charts.tpsCurve")}</th>
              </tr>
            </thead>
            <tbody>
              <For each={props.attempts}>
                {(point, idx) => (
                  <tr class="border-b border-border-weak-base last:border-b-0">
                    <td class="px-2 py-1 text-text-strong">#{idx() + 1}</td>
                    <td class="px-2 py-1 text-text-base">{point.status}</td>
                    <td class="px-2 py-1 text-v2-text-text-muted">{point.transport ?? "—"}</td>
                    <td class="px-2 py-1 text-end">
                      {point.reuseRate !== undefined ? props.formatPercent(Math.round(point.reuseRate * 10) / 10) : "—"}
                    </td>
                    <td class="px-2 py-1 text-end">
                      {point.ttftMs !== undefined ? `${props.formatNumber(point.ttftMs)} ms` : "—"}
                    </td>
                    <td class="px-2 py-1 text-end">
                      {point.tps !== undefined ? props.formatNumber(Math.round(point.tps * 10) / 10) : "—"}
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
    </section>
  )
}
