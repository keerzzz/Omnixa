import { splitProps, type JSX } from "solid-js"
import { useI18n } from "../context/i18n"

interface ResizeHandleProps extends Omit<JSX.HTMLAttributes<HTMLDivElement>, "onResize"> {
  direction: "horizontal" | "vertical"
  edge?: "start" | "end"
  size: number
  min: number
  max: number
  onResize: (size: number) => void
  onCollapse?: () => void
  /** Called while dragging when size crosses `collapseThreshold`. */
  onCollapseChange?: (collapsed: boolean) => void
  collapseThreshold?: number
}

export function ResizeHandle(props: ResizeHandleProps) {
  const i18n = useI18n()

  const [local, rest] = splitProps(props, [
    "direction",
    "edge",
    "size",
    "min",
    "max",
    "onResize",
    "onCollapse",
    "onCollapseChange",
    "collapseThreshold",
    "class",
    "classList",
  ])

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return

    if (event.key === "Enter" && local.onCollapse) {
      event.preventDefault()
      local.onCollapse()

      return
    }

    const horizontal = local.direction === "horizontal"
    const edge = local.edge ?? (horizontal ? "end" : "start")

    const rtl =
      horizontal && event.currentTarget instanceof Element && getComputedStyle(event.currentTarget).direction === "rtl"

    const forward = horizontal ? event.key === "ArrowRight" : event.key === "ArrowDown"
    const backward = horizontal ? event.key === "ArrowLeft" : event.key === "ArrowUp"

    if (!forward && !backward && event.key !== "Home" && event.key !== "End") return
    event.preventDefault()
    const sign = (edge === "start") !== rtl ? -1 : 1
    const delta = (forward ? 1 : -1) * sign * (event.shiftKey ? 50 : 10)

    if (backward || forward) {
      if (delta < 0 && local.size <= local.min && local.onCollapse) {
        local.onCollapse()

        return
      }

      local.onResize(Math.min(local.max, Math.max(local.min, local.size + delta)))

      return
    }

    local.onResize(event.key === "Home" ? local.min : local.max)
  }

  const handleMouseDown = (e: MouseEvent) => {
    if (e.detail > 1) return
    e.preventDefault()
    const edge = local.edge ?? (local.direction === "vertical" ? "start" : "end")
    const start = local.direction === "horizontal" ? e.clientX : e.clientY

    const rtl =
      local.direction === "horizontal" &&
      e.currentTarget instanceof Element &&
      getComputedStyle(e.currentTarget).direction === "rtl"

    const startSize = local.size
    const min = local.min
    const max = local.max
    const threshold = local.collapseThreshold ?? 0
    const onResize = local.onResize
    const onCollapse = local.onCollapse
    const onCollapseChange = local.onCollapseChange
    let current = startSize
    let collapsed = false

    document.body.style.userSelect = "none"
    document.body.style.overflow = "hidden"

    const onMouseMove = (moveEvent: MouseEvent) => {
      const pos = local.direction === "horizontal" ? moveEvent.clientX : moveEvent.clientY

      const delta =
        local.direction === "vertical"
          ? edge === "end"
            ? pos - start
            : start - pos
          : (edge === "start") !== rtl
            ? start - pos
            : pos - start

      current = startSize + delta
      const nextCollapsed = threshold > 0 && current < threshold

      if (nextCollapsed !== collapsed) {
        collapsed = nextCollapsed
        onCollapseChange?.(collapsed)
      }

      onResize(Math.min(max, Math.max(min, current)))
    }

    const onMouseUp = () => {
      document.body.style.userSelect = ""
      document.body.style.overflow = ""
      document.removeEventListener("mousemove", onMouseMove)
      document.removeEventListener("mouseup", onMouseUp)

      if (collapsed) {
        onCollapse?.()

        return
      }

      onCollapseChange?.(false)
    }

    document.addEventListener("mousemove", onMouseMove)
    document.addEventListener("mouseup", onMouseUp)
  }

  return (
    <div
      {...rest}
      role="separator"
      tabIndex={0}
      aria-label={props["aria-label"] ?? i18n.t("ui.resize.panel")}
      aria-orientation={local.direction === "horizontal" ? "vertical" : "horizontal"}
      aria-valuemin={local.min}
      aria-valuemax={local.max}
      aria-valuenow={local.size}
      data-component="resize-handle"
      data-direction={local.direction}
      data-edge={local.edge ?? (local.direction === "vertical" ? "start" : "end")}
      classList={{
        ...local.classList,
        [local.class ?? ""]: !!local.class,
      }}
      onMouseDown={handleMouseDown}
      onKeyDown={handleKeyDown}
    />
  )
}
