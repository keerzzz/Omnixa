import type { ExecutionSourceCatalogEntry } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { Popover } from "@omnixa/ui/popover"
import { Tooltip } from "@omnixa/ui/tooltip"
import { For, Show, createMemo } from "solid-js"
import { createStore } from "solid-js/store"
import type { ExecutionSourceControl } from "@/providers/models/execution-source"

function sourceLabel(entry: ExecutionSourceCatalogEntry | undefined, sourceID: string | undefined) {
  if (entry) return entry.name
  if (!sourceID || sourceID === "builtin") return "Omnixa"
  if (sourceID === "claude-code") return "Claude Code"
  if (sourceID === "codex") return "Codex"
  return sourceID
}

export function ComposerExecutionSourceControl(props: { control: ExecutionSourceControl; onClose?: () => void }) {
  const [state, setState] = createStore({ open: false })
  const current = () => props.control.selection()
  const activeEntry = () => props.control.entry()
  const unavailable = () => props.control.unavailableReason()
  const isExternal = () => Boolean(current() && current()?.source !== "builtin")

  const label = createMemo(() => {
    const base = sourceLabel(activeEntry(), current()?.source)
    const externalModel = current()?.model
    if (isExternal() && externalModel) return `${base} · ${externalModel}`
    return base
  })

  const selectEntry = (entry: ExecutionSourceCatalogEntry) => {
    if (entry.id === "builtin") {
      props.control.select({ source: "builtin", contributionID: entry.contributionID })
      setState("open", false)
      props.onClose?.()
      return
    }
    props.control.select({
      source: entry.id,
      contributionID: entry.contributionID,
    })
  }

  return (
    <Show when={props.control.catalog().length > 1 || isExternal() || Boolean(unavailable())}>
      <Tooltip placement="top" gutter={4} value={unavailable() ?? `Execution source: ${label()}`}>
        <Popover
          open={state.open}
          onOpenChange={(open) => {
            setState("open", open)
            if (!open) props.onClose?.()
          }}
          placement="top-start"
          title="Execution source"
          triggerAs={Button}
          triggerProps={{
            "data-action": "composer-execution-source",
            variant: "ghost-muted",
            size: "normal",
            class: "min-w-0 max-w-[200px] justify-start ![font-weight:440]",
            style: { height: "28px" },
          }}
          trigger={
            <>
              <span class="truncate leading-4">{label()}</span>
              <Show when={unavailable()}>
                <span class="shrink-0 text-text-weak">(unavailable)</span>
              </Show>
              <span class="-ml-0.5 -mr-1 flex shrink-0">
                <Icon name="chevron-down" />
              </span>
            </>
          }
          class="flex min-h-0 flex-col [&>[data-slot=popover-body]]:min-h-0 [&>[data-slot=popover-body]]:overflow-y-auto"
          style={{ width: "320px", "max-height": "min(60dvh, 420px)" }}
        >
          <div class="flex flex-col gap-2 py-1 text-12-regular">
            <div class="flex flex-col gap-1">
              <For each={props.control.catalog()}>
                {(entry) => {
                  const selected = () => (current()?.source ?? "builtin") === entry.id
                  const ready = () => entry.enabled && entry.availability.status === "ready"
                  const statusText = () => {
                    if (!entry.enabled) return "Disabled"
                    if (entry.availability.status === "ready") return entry.cliVersion ?? entry.sdkVersion ?? "Ready"
                    return entry.availability.reason
                  }

                  return (
                    <button
                      type="button"
                      data-execution-source-option={entry.id}
                      class="flex w-full items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-left transition-colors"
                      classList={{
                        "border-v2-border-border-strong bg-v2-background-bg-layer-02": selected(),
                        "border-transparent hover:bg-v2-background-bg-layer-02/60": !selected(),
                        "opacity-70": !ready(),
                      }}
                      onClick={() => selectEntry(entry)}
                    >
                      <div class="flex min-w-0 flex-col gap-0.5">
                        <span class="truncate font-medium text-text-strong">{entry.name}</span>
                        <span class="truncate text-11-regular text-text-weak">{statusText()}</span>
                      </div>
                      <Show when={selected()}>
                        <Icon name="check" size="small" class="shrink-0 text-text-strong" />
                      </Show>
                    </button>
                  )
                }}
              </For>
            </div>

            <Show when={isExternal() && activeEntry() && (activeEntry()?.models.length ?? 0) > 0}>
              <div class="flex flex-col gap-1 border-t border-v2-border-border-base pt-2">
                <span class="px-1 text-11-medium text-text-weak">External model</span>
                <For each={activeEntry()?.models ?? []}>
                  {(model) => {
                    const active = () => current()?.model === model.id
                    return (
                      <button
                        type="button"
                        data-execution-source-model={model.id}
                        class="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left hover:bg-v2-background-bg-layer-02/60"
                        classList={{ "bg-v2-background-bg-layer-02 font-medium text-text-strong": active() }}
                        onClick={() => {
                          props.control.setModel(model.id, model.modelProvider)
                          setState("open", false)
                          props.onClose?.()
                        }}
                      >
                        <span class="truncate">{model.name}</span>
                        <Show when={active()}>
                          <Icon name="check" size="small" class="shrink-0" />
                        </Show>
                      </button>
                    )
                  }}
                </For>
              </div>
            </Show>

            <Show when={isExternal() && activeEntry() && (activeEntry()?.instances.length ?? 0) > 1}>
              <div class="flex flex-col gap-1 border-t border-v2-border-border-base pt-2">
                <span class="px-1 text-11-medium text-text-weak">Connection</span>
                <For each={activeEntry()?.instances ?? []}>
                  {(instance) => {
                    const active = () =>
                      JSON.stringify(current()?.connection ?? null) === JSON.stringify(instance.connection)
                    return (
                      <button
                        type="button"
                        data-execution-source-instance={instance.id}
                        class="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left hover:bg-v2-background-bg-layer-02/60"
                        classList={{ "bg-v2-background-bg-layer-02 font-medium text-text-strong": active() }}
                        onClick={() => props.control.setConnection(instance.connection)}
                      >
                        <span class="truncate">{instance.label}</span>
                        <Show when={active()}>
                          <Icon name="check" size="small" class="shrink-0" />
                        </Show>
                      </button>
                    )
                  }}
                </For>
              </div>
            </Show>
          </div>
        </Popover>
      </Tooltip>
    </Show>
  )
}

/**
 * Host-owned read-only status fallback rendered when the model selector extension is unloaded or an external
 * execution source becomes unavailable. Never reuses `[data-action="composer-model"]`, keeping extension
 * withdrawal semantics intact while ensuring the user always sees active/unavailable source status without dead buttons.
 */
export function ComposerSourceStatusFallback(props: {
  sourceName: string
  unavailableReason?: string
  selectorWithdrawn: boolean
}) {
  return (
    <Show when={props.unavailableReason || props.selectorWithdrawn}>
      <span
        data-slot="composer-source-status"
        class="inline-flex max-w-[220px] items-center gap-1.5 truncate rounded px-2 py-0.5 text-12-regular text-text-weak"
        title={props.unavailableReason ?? props.sourceName}
      >
        <span class="truncate">{props.sourceName}</span>
        <Show when={props.unavailableReason}>
          <span class="shrink-0">· unavailable</span>
        </Show>
      </span>
    </Show>
  )
}
