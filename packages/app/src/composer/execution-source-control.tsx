import type { ExecutionSourceCatalogEntry, ExecutionSourceConnection } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { For, Show, createMemo, createSignal } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { ExecutionSourceIcon } from "@/providers/models/execution-source-icon"
import {
  canAcceptCustomExecutionSourceModel,
  executionSourceModels,
  executionSourceSnapshot,
  resolveActiveExecutionSourceConnection,
  sameExecutionSourceConnection,
  type ExecutionSourceControl,
} from "@/providers/models/execution-source-helpers"

export function executionSourceShortLabel(
  entry: ExecutionSourceCatalogEntry | undefined,
  sourceID: string | undefined,
  t: ReturnType<typeof useLanguage>["t"],
) {
  const id = entry?.id ?? sourceID

  if (!id || id === "builtin") return t("composer.executionSource.tab.omnixa")

  if (id === "claude-code") return t("composer.executionSource.tab.claude")

  if (id === "codex") return t("composer.executionSource.tab.codex")

  return entry?.name ?? id
}

export function ExecutionSourceSegmentTabs(props: {
  sources: readonly ExecutionSourceCatalogEntry[]
  activeTab: string
  onSelectTab: (sourceID: string) => void
}) {
  const language = useLanguage()

  return (
    <div class="px-2 pt-2 pb-1">
      <div
        role="tablist"
        aria-label={language.t("settings.executionSources.title")}
        class="grid gap-0.5 rounded-lg bg-v2-background-bg-base p-0.5 border border-v2-border-border-muted"
        style={{ "grid-template-columns": `repeat(${Math.min(3, props.sources.length + 1)}, minmax(0, 1fr))` }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={props.activeTab === "builtin"}
          data-execution-source-tab="builtin"
          class="flex h-7 min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-12-medium transition-colors"
          classList={{
            "bg-v2-background-bg-layer-01 text-v2-text-text-base shadow-xs": props.activeTab === "builtin",
            "text-v2-text-text-muted hover:text-v2-text-text-base": props.activeTab !== "builtin",
          }}
          onClick={() => props.onSelectTab("builtin")}
        >
          <ExecutionSourceIcon sourceID="builtin" size={14} />
          <span class="truncate">{language.t("composer.executionSource.tab.omnixa")}</span>
        </button>
        <For each={props.sources}>
          {(entry) => {
            const active = () => props.activeTab === entry.id
            const warning = () => !entry.enabled || entry.availability.status !== "ready"

            return (
              <button
                type="button"
                role="tab"
                aria-selected={active()}
                title={entry.name}
                data-execution-source-tab={entry.id}
                class="flex h-7 min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-12-medium transition-colors"
                classList={{
                  "bg-v2-background-bg-layer-01 text-v2-text-text-base shadow-xs": active(),
                  "text-v2-text-text-muted hover:text-v2-text-text-base": !active(),
                }}
                onClick={() => props.onSelectTab(entry.id)}
              >
                <ExecutionSourceIcon sourceID={entry.id} size={14} />
                <span class="truncate">{executionSourceShortLabel(entry, entry.id, language.t)}</span>
                <Show when={warning()}>
                  <span class="size-1.5 shrink-0 rounded-full bg-icon-warning-base" />
                </Show>
              </button>
            )
          }}
        </For>
      </div>
    </div>
  )
}

export function ExecutionSourceExternalPanel(props: {
  control: ExecutionSourceControl
  entry: ExecutionSourceCatalogEntry | undefined
  sourceID: string
  search: string
  selectedConnection?: ExecutionSourceConnection
  commitError?: string
  canReturnToOmnixa?: boolean
  onSelectConnection: (connection: ExecutionSourceConnection) => void
  onCommitModel: (modelID: string, modelProvider?: string) => void
  onCommitCustomModel: () => void
  onReturnToOmnixa: () => void
  onOpenSettings?: () => void
}) {
  const language = useLanguage()

  const currentSelection = () => props.control.selection()

  const isSelectedSource = () => {
    const current = currentSelection()

    if (!current || current.source !== props.sourceID) return false

    if (props.entry && current.contributionID && current.contributionID !== props.entry.contributionID) return false

    return true
  }

  const resolvedConnection = createMemo(() =>
    resolveActiveExecutionSourceConnection(props.entry, props.selectedConnection, currentSelection()),
  )

  const activeConnection = () => {
    const resolved = resolvedConnection()

    return resolved.ok ? resolved.connection : props.selectedConnection
  }

  const snapshot = createMemo(() =>
    resolvedConnection().ok ? executionSourceSnapshot(props.entry, activeConnection()) : undefined,
  )

  const choices = createMemo(() =>
    resolvedConnection().ok ? executionSourceModels(props.entry, activeConnection()) : [],
  )

  const filteredModels = createMemo(() => {
    const models = choices()
    const query = props.search.trim().toLowerCase()

    if (!query) return models

    return models.filter(
      (item) =>
        item.id.toLowerCase().includes(query) ||
        item.name.toLowerCase().includes(query) ||
        (item.modelProvider?.toLowerCase().includes(query) ?? false),
    )
  })

  const exactModelMatch = createMemo(() => {
    const query = props.search.trim().toLowerCase()

    if (!query) return false

    return choices().some((item) => item.id.toLowerCase() === query || item.name.toLowerCase() === query)
  })

  const customAllowed = () => {
    const resolved = resolvedConnection()

    if (!resolved.ok) return false

    return canAcceptCustomExecutionSourceModel(props.entry, resolved.connection)
  }

  const sourceReady = () =>
    Boolean(
      props.entry && props.entry.enabled && props.entry.verifiedProducer && props.entry.availability.status === "ready",
    )

  const statusMessage = () => {
    if (props.control.connected?.() === false) return language.t("composer.executionSource.connecting")

    if (props.control.catalogLoaded?.() === false && !props.entry) return language.t("composer.executionSource.loading")

    if (!props.entry) return language.t("settings.executionSources.status.unavailable")

    if (!props.entry.enabled) return language.t("settings.executionSources.status.disabled")

    if (props.entry.availability.status === "missing_dependency")
      return language.t("settings.executionSources.status.missingDependency")

    if (props.entry.availability.status === "protocol_incompatible")
      return language.t("settings.executionSources.status.protocolIncompatible")

    if (props.entry.availability.status === "unverified_producer")
      return language.t("settings.executionSources.status.unverifiedProducer")

    if (props.entry.availability.status !== "ready") return language.t("settings.executionSources.status.unavailable")

    return undefined
  }

  const unsupportedEffort = () => (isSelectedSource() ? props.control.unsupportedEffort?.() : undefined)

  return (
    <div class="flex flex-col gap-1.5 px-1.5 py-2 text-12-regular" data-slot="execution-source-panel">
      <Show when={props.control.catalogError?.()}>
        <div
          role="status"
          class="mx-1 rounded-md border border-v2-border-border-muted bg-v2-background-bg-layer-02 px-2.5 py-1.5 text-11-regular text-icon-warning-base"
        >
          {language.t("composer.executionSource.refreshFailed")}
        </div>
      </Show>

      <Show when={statusMessage()}>
        {(reason) => (
          <div
            role="status"
            class="mx-1 flex flex-col gap-2 rounded-md border border-v2-border-border-muted bg-v2-background-bg-layer-02 px-2.5 py-2 text-12-regular text-v2-text-text-muted"
          >
            <span>{reason()}</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <Show when={props.canReturnToOmnixa !== false}>
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  data-action="return-to-omnixa"
                  onClick={props.onReturnToOmnixa}
                >
                  {language.t("composer.executionSource.returnToOmnixa")}
                </Button>
              </Show>
              <Show when={props.onOpenSettings}>
                {(open) => (
                  <Button
                    type="button"
                    variant="ghost"
                    size="small"
                    data-action="open-execution-source-settings"
                    onClick={open()}
                  >
                    {language.t("composer.executionSource.openSettings")}
                  </Button>
                )}
              </Show>
            </div>
          </div>
        )}
      </Show>

      <Show when={unsupportedEffort()}>
        {(saved) => (
          <div
            role="status"
            class="mx-1 rounded-md border border-v2-border-border-muted bg-v2-background-bg-layer-02 px-2.5 py-1.5 text-11-regular text-icon-warning-base"
          >
            {language.t("composer.executionSource.unsupportedEffort", { effort: saved() })}
          </div>
        )}
      </Show>

      <Show when={sourceReady() && props.entry}>
        {(entry) => (
          <>
            <Show when={snapshot() && snapshot()?.status !== "ready"}>
              <div
                role="status"
                class="flex items-center justify-between gap-2 px-2.5 py-1 text-11-regular text-v2-text-text-muted"
              >
                {language.t(
                  snapshot()?.status === "stale"
                    ? "settings.executionSources.stale"
                    : "settings.executionSources.noCatalog",
                )}
                <Show when={props.onOpenSettings}>
                  {(open) => (
                    <Button type="button" size="small" variant="ghost" onClick={open()}>
                      {language.t("composer.executionSource.openSettings")}
                    </Button>
                  )}
                </Show>
              </div>
            </Show>
            <Show when={props.search.trim().length > 0 && !exactModelMatch() && customAllowed()}>
              <button
                type="button"
                data-execution-source-custom-model={props.search.trim()}
                class="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover focus-visible:outline-none"
                onClick={props.onCommitCustomModel}
              >
                <ExecutionSourceIcon sourceID={entry().id} size={15} />
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="truncate font-medium text-v2-text-text-base">
                    {language.t("composer.executionSource.useCustomModel", { id: props.search.trim() })}
                  </span>
                  <span class="truncate text-11-regular text-v2-text-text-muted">
                    {language.t("composer.executionSource.useCustomModelDescription")}
                  </span>
                </div>
                <Icon name="plus" size="small" class="shrink-0 text-v2-icon-icon-muted" />
              </button>
            </Show>
            <Show when={props.commitError}>
              {(message) => (
                <div role="alert" class="px-2.5 text-11-regular text-text-feedback-error">
                  {message()}
                </div>
              )}
            </Show>

            <Show when={filteredModels().length > 0}>
              <div class="flex flex-col gap-0.5">
                <span class="px-2.5 pb-0.5 text-11-medium text-v2-text-text-muted">
                  {language.t("composer.executionSource.modelsLabel")}
                </span>
                <For each={filteredModels()}>
                  {(model) => {
                    const active = () =>
                      isSelectedSource() &&
                      sameExecutionSourceConnection(
                        currentSelection()?.connection ?? entry().instances[0]?.connection,
                        activeConnection(),
                      ) &&
                      (currentSelection()?.model === model.id ||
                        (!currentSelection()?.model &&
                          (entry().snapshots ? model.id === "default" : Boolean(model.isDefault))))

                    const label = () =>
                      model.id === "default"
                        ? language.t("composer.executionSource.followDefaultNamed", {
                            source: entry().name,
                          })
                        : model.name

                    return (
                      <button
                        type="button"
                        data-execution-source-model={model.id}
                        aria-pressed={active()}
                        class="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover focus-visible:outline-none"
                        classList={{ "bg-v2-overlay-simple-overlay-hover": active() }}
                        onClick={() => props.onCommitModel(model.id, model.modelProvider)}
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <ExecutionSourceIcon sourceID={entry().id} size={15} class="text-v2-icon-icon-base" />
                          <div class="flex min-w-0 flex-col gap-0.5">
                            <span
                              class="truncate text-13-regular text-v2-text-text-base"
                              classList={{ "font-medium": active() }}
                            >
                              {label()}
                            </span>
                            <Show when={model.id !== "default"}>
                              <span class="break-all text-11-regular text-v2-text-text-muted">
                                {[model.modelProvider, model.id].filter(Boolean).join(" · ")}
                              </span>
                            </Show>
                          </div>
                        </div>
                        <div class="flex shrink-0 items-center gap-1.5">
                          <Show when={model.isDefault && !active()}>
                            <span class="text-11-regular text-v2-text-text-muted">
                              {language.t("composer.executionSource.defaultBadge")}
                            </span>
                          </Show>
                          <Show when={active()}>
                            <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
                          </Show>
                        </div>
                      </button>
                    )
                  }}
                </For>
              </div>
            </Show>

            <Show when={entry().instances.length > 1}>
              <div class="mt-1 flex flex-col gap-0.5 border-t border-v2-border-border-muted pt-1.5">
                <span class="px-2.5 pb-0.5 text-11-medium text-v2-text-text-muted">
                  {language.t("composer.executionSource.connectionsLabel")}
                </span>
                <For each={entry().instances}>
                  {(instance) => {
                    const active = () => sameExecutionSourceConnection(activeConnection(), instance.connection)

                    return (
                      <button
                        type="button"
                        disabled={!instance.available}
                        data-execution-source-instance={instance.id}
                        class="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-50"
                        classList={{ "bg-v2-overlay-simple-overlay-hover font-medium": active() }}
                        onClick={() => props.onSelectConnection(instance.connection)}
                      >
                        <span class="truncate text-12-regular text-v2-text-text-base">{instance.label}</span>
                        <Show when={active()}>
                          <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
                        </Show>
                      </button>
                    )
                  }}
                </For>
              </div>
            </Show>
          </>
        )}
      </Show>
    </div>
  )
}

export function ExecutionSourceRefreshButton(props: { control: ExecutionSourceControl; class?: string }) {
  const language = useLanguage()
  const [spinning, setSpinning] = createSignal(false)

  const handleRefresh = async () => {
    if (spinning() || !props.control.refresh) return
    setSpinning(true)

    try {
      await props.control.refresh()
    } finally {
      setSpinning(false)
    }
  }

  return (
    <Show when={props.control.refresh}>
      <IconButton
        type="button"
        data-action="refresh-execution-sources"
        icon={<Icon name="refresh" class={spinning() ? "animate-spin" : undefined} />}
        variant="ghost"
        size="small"
        class={`size-5 shrink-0 ${props.class ?? ""}`}
        aria-label={language.t("composer.executionSource.refresh")}
        onClick={() => void handleRefresh()}
      />
    </Show>
  )
}

/**
 * Host-owned read-only status fallback rendered when the model selector extension is unloaded.
 * Never reuses `[data-action="composer-model"]`, keeping extension withdrawal semantics intact
 * while ensuring the user still sees active/unavailable source status without dead buttons.
 */
export function ComposerSourceStatusFallback(props: {
  sourceName: string
  unavailableReason?: string
  selectorWithdrawn: boolean
}) {
  const language = useLanguage()

  return (
    <Show when={props.selectorWithdrawn}>
      <span
        data-slot="composer-source-status"
        class="inline-flex max-w-[220px] items-center gap-1.5 truncate rounded px-2 py-0.5 text-12-regular text-text-weak"
        title={props.unavailableReason ?? props.sourceName}
      >
        <span class="truncate">{props.sourceName}</span>
        <Show when={props.unavailableReason}>
          <span class="shrink-0">· {language.t("composer.executionSource.status.unavailable")}</span>
        </Show>
      </span>
    </Show>
  )
}
