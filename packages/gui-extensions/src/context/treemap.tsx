import { createMemo, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { createResizeObserver } from "@solid-primitives/resize-observer"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import type { IconName } from "@omnixa/ui/icons/catalog"
import { Tooltip } from "@omnixa/ui/tooltip"
import type { SessionAttemptInputCategoryItem } from "@omnixa/client/promise"
import type { InputCategoryKey } from "@omnixa/schema/session-attempt"
import { useExtension } from "../sdk"
import { layoutTreemap } from "./composition"
import type { createSessionContextFormatter } from "./format"

export type ContextHighlight = { readonly key: InputCategoryKey; readonly item?: number }

type Row = {
  readonly key: InputCategoryKey
  readonly tokens: number | undefined
  readonly estimatedTokens: number | undefined
  readonly expandable: boolean
  readonly color: string
  readonly icon: IconName
  readonly items: readonly SessionAttemptInputCategoryItem[]
  readonly itemCount: number
  readonly truncated: boolean
}

type Tile = {
  row: Row
  tokens: number | undefined
  label: string
  index?: number
}

export function ContextTreemap(props: {
  baseId: string
  rows: readonly Row[]
  total: number | undefined
  expanded: InputCategoryKey | undefined
  highlighted: ContextHighlight | undefined
  onHighlight: (value: ContextHighlight | undefined) => void
  onOpen: (key: InputCategoryKey) => void
  onClose: (key: InputCategoryKey) => void
  format: ReturnType<typeof createSessionContextFormatter>
}) {
  const ctx = useExtension()
  // Keep the last size across empty details so the category tile can receive focus immediately on return.
  const [size, setSize] = createStore({ width: 0, height: 0 })
  const expanded = createMemo(() => props.rows.find((row) => row.key === props.expanded))
  const category = (key: InputCategoryKey) => ctx.t("composition.category." + key)

  const nodes = createMemo<Tile[]>(() => {
    const row = expanded()

    if (!row) return props.rows.map((row) => ({ row, label: category(row.key), tokens: row.tokens }))

    const items = row.items.map((item, index) => ({ row, index, label: item.label, tokens: item.estimatedTokens }))

    // Core truncates the item list but keeps the estimate for the whole category.
    if (row.truncated && row.estimatedTokens !== undefined) {
      const omitted = row.estimatedTokens - items.reduce((sum, item) => sum + item.tokens, 0)

      if (omitted > 0)
        items.push({ row, index: items.length, label: ctx.t("composition.omittedItems"), tokens: omitted })
    }

    return items
  })

  const tiles = createMemo(() => layoutTreemap(nodes(), size))
  let back: HTMLButtonElement | undefined

  return (
    <section class="context-visual" aria-label={ctx.t("composition.mapTitle")}>
      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h4 class="text-13-medium text-text-strong">{ctx.t("composition.mapTitle")}</h4>
        <Show when={props.total !== undefined}>
          <span class="text-12-medium text-text-strong tabular-nums">{props.format.number(props.total)}</span>
        </Show>
      </div>
      <Show when={expanded()}>
        {(row) => (
          <div class="context-map-crumb">
            <Button ref={back} type="button" size="small" variant="ghost" onClick={() => props.onClose(row().key)}>
              <Icon name="chevron-left" size="small" />
              {ctx.t("composition.mapBack")}
            </Button>
            <span class="truncate text-13-medium text-text-strong">{category(row().key)}</span>
            <span class="shrink-0 text-12-regular text-v2-text-text-muted tabular-nums">
              <Show when={props.format.share(row().tokens, props.total)}>{(share) => share() + " · "}</Show>
              {props.format.compact(row().tokens)}
            </span>
          </div>
        )}
      </Show>
      <Show
        when={nodes().some((node) => (node.tokens ?? 0) > 0)}
        fallback={
          <p class="text-12-regular text-v2-text-text-muted">
            {ctx.t(expanded() ? "composition.emptyDetails" : "composition.mapEmpty")}
          </p>
        }
      >
        <div
          ref={(element) =>
            createResizeObserver(element, (rect) => setSize({ width: rect.width, height: rect.height }))
          }
          data-slot="context-treemap"
          role="group"
          aria-label={ctx.t("composition.barLabel")}
        >
          <For each={tiles().map((tile) => tile.item)}>
            {(node, index) => {
              // Keep the focused button mounted while the panel resizes.
              const tile = () => tiles()[index()]
              const row = node.row

              const share = () =>
                props.format.share(node.tokens, node.index === undefined ? props.total : row.estimatedTokens)

              const description = () => {
                const tokens = props.format.number(node.tokens)
                const percent = share()

                if (node.index === undefined)
                  return ctx.t("composition.tileAria", { category: node.label, tokens, percent: percent ?? "—" })

                return percent === undefined
                  ? ctx.t("composition.itemEstimate", { label: node.label, tokens })
                  : ctx.t("composition.itemAria", { label: node.label, tokens, percent })
              }

              const pick = () => props.onHighlight({ key: row.key, item: node.index })

              const active = () =>
                props.highlighted?.key === row.key &&
                (props.highlighted.item === undefined || props.highlighted.item === node.index)

              const content = () => (
                <>
                  <span class="context-tile-label">
                    <Show when={node.index === undefined}>
                      <Icon name={row.icon} size="small" />
                    </Show>
                    <span class="truncate">{node.label}</span>
                    <Show when={node.index === undefined && row.itemCount > 0}>
                      <span class="context-tile-count">{row.itemCount}</span>
                    </Show>
                  </span>
                  <span class="context-tile-values tabular-nums">
                    <span>{share()}</span>
                    <span class="context-tile-count">{props.format.compact(node.tokens)}</span>
                  </span>
                </>
              )

              return (
                <div
                  data-slot="context-tile"
                  data-highlighted={active()}
                  data-dimmed={props.highlighted !== undefined && !active()}
                  style={{
                    left: tile().x + "px",
                    top: tile().y + "px",
                    width: tile().width + "px",
                    height: tile().height + "px",
                    "--context-tile-color": row.color,
                  }}
                  onMouseEnter={pick}
                  onMouseLeave={() => props.onHighlight(undefined)}
                >
                  <Tooltip
                    class="context-tile-tooltip"
                    value={description()}
                    contentStyle={{ "max-width": "min(320px, 90vw)", "overflow-wrap": "anywhere" }}
                  >
                    <Show
                      when={node.index === undefined && row.expandable}
                      fallback={
                        <div class="context-tile-face" role="img" aria-label={description()}>
                          {content()}
                        </div>
                      }
                    >
                      <button
                        id={props.baseId + "-tile-" + row.key}
                        type="button"
                        class="context-tile-face"
                        aria-label={description()}
                        aria-expanded={false}
                        aria-controls={props.baseId + "-cat-" + row.key}
                        onFocus={pick}
                        onBlur={() => props.onHighlight(undefined)}
                        onClick={() => {
                          props.onOpen(row.key)
                          back?.focus()
                        }}
                      >
                        {content()}
                      </button>
                    </Show>
                  </Tooltip>
                </div>
              )
            }}
          </For>
        </div>
        <Show when={!expanded() && tiles().some((tile) => tile.item.row.expandable)}>
          <p class="text-12-regular text-v2-text-text-muted">{ctx.t("composition.mapHint")}</p>
        </Show>
        <Show when={expanded()}>
          {(row) => (
            <p class="text-12-regular text-v2-text-text-muted">
              {ctx.t("composition.mapEstimate")}
              <Show when={row().truncated}>
                {" "}
                {ctx.t("composition.truncated", { shown: row().items.length, total: row().itemCount })}
              </Show>
            </p>
          )}
        </Show>
      </Show>
    </section>
  )
}
