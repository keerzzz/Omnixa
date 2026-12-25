import { Popover } from "@kobalte/core/popover"
import { Component, ComponentProps, createEffect, createMemo, For, JSX, Show, Suspense, lazy, on } from "solid-js"
import { createStore } from "solid-js/store"
import { createMediaQuery } from "@solid-primitives/media"
import { useLocal, type ModelSelection } from "@/providers/models/selection"
import { useDialog } from "@omnixa/ui/context/dialog"
import { sortProviderGroups } from "@/providers/catalog/order"
import { Button } from "@omnixa/ui/button"
import { Badge } from "@omnixa/ui/badge"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@omnixa/ui/dialog"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { ScrollView } from "@omnixa/ui/scroll-view"
import { Tooltip } from "@omnixa/ui/tooltip"
import { Menu } from "@omnixa/ui/menu"
import { TextInput } from "@omnixa/ui/text-input"
import { ModelTooltip } from "./tooltip"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import { useData } from "@/runtime/server/current"
import { useWorkspaceLocation } from "@/workspaces/location"
import { decode64 } from "@/runtime/persistence/base64"
import { handleDocumentSearchKeydown } from "@/shell/commands/search-keydown"
import { createMenuDismissController } from "@/shell/commands/menu-dismiss"
import { createEventListener } from "@solid-primitives/event-listener"
import { matchesModelSearch } from "./search"
import { selectionKey } from "./key"
import type { ExecutionSourceCatalogEntry, ExecutionSourceConnection, ModelGroupCurrent } from "@omnixa/client/promise"
import { SettingsList } from "@/settings/list"
import { ProviderModelIcon, ProviderModelSections } from "@/providers/models/provider-group"
import {
  ExecutionSourceExternalPanel,
  ExecutionSourceRefreshButton,
  ExecutionSourceSegmentTabs,
  executionSourceShortLabel,
} from "@/composer/execution-source-control"
import {
  canAcceptCustomExecutionSourceModel,
  executionSourceModels,
  isExecutionSourceCandidateReady,
  resolveActiveExecutionSourceConnection,
  validateCustomExecutionSourceModel,
  type ExecutionSourceControl,
} from "./execution-source-helpers"
import "@/settings/settings.css"
import "./select-dialog.css"

const MobilePanelDrawer = lazy(async () => {
  const { MobilePanelDrawer } = await import("@/shell/mobile-panel-drawer")

  return { default: MobilePanelDrawer }
})

type ModelState = ModelSelection

type ModelItem = ReturnType<ModelState["list"]>[number]

const isFree = (model: ModelItem) => model.metadata?.quote?.status === "free"

const modelKey = (model: ModelItem) => selectionKey({ providerID: model.provider.id, modelID: model.id })

const groupKey = (group: Pick<ModelGroupCurrent, "groupID">) => selectionKey({ type: "group", groupID: group.groupID })

const manageKey = "action:manage"

const sortModelGroups = (a: { category: string; items: ModelItem[] }, b: { category: string; items: ModelItem[] }) =>
  sortProviderGroups(a, b)

const ModelList: Component<{
  mobile?: boolean
  open?: boolean
  provider?: string
  onSelect: () => void
  model?: ModelState
}> = (props) => {
  const language = useLanguage()

  const controller = createModelSelectorController({
    model: props.model,
    provider: () => props.provider,
    onSelect: props.onSelect,
  })

  const [store, setStore] = createStore<{ search: string; active: string; collapsed: Record<string, boolean> }>({
    search: "",
    active: props.mobile ? (controller.current() ?? "") : "",
    collapsed: {},
  })

  createEffect(
    on(
      () => props.open,
      (open) => {
        if (!props.mobile || !open) return
        setStore({ search: "", active: controller.current() ?? "" })
      },
    ),
  )
  const models = createMemo(() => controller.models(store.search))
  const modelGroupOptions = () => controller.modelGroups(store.search)
  const modelGroups = createMemo(() => controller.groups(models()))
  const expanded = (provider: string) => store.search.length > 0 || !store.collapsed[provider]

  const visibleModels = () => models().filter((item) => expanded(item.provider.id))

  let scrollRef: HTMLDivElement | undefined

  const setSearch = (value: string) => {
    const group = controller.modelGroups(value).find((group) => !group.unavailable)
    const first = controller.models(value).find((item) => value.length > 0 || !store.collapsed[item.provider.id])
    setStore({ search: value, active: group ? groupKey(group) : first ? modelKey(first) : "" })
  }

  const moveActive = (delta: number) => {
    const keys = [
      ...modelGroupOptions()
        .filter((group) => !group.unavailable)
        .map(groupKey),
      ...visibleModels().map(modelKey),
    ]

    if (keys.length === 0) return
    const index = keys.indexOf(store.active)
    const start = index === -1 ? (delta > 0 ? -1 : 0) : index
    setStore("active", keys[(start + delta + keys.length) % keys.length])
    queueMicrotask(() => {
      scrollRef
        ?.querySelector<HTMLElement>(`[data-option-key="${CSS.escape(store.active)}"]`)
        ?.scrollIntoView({ block: "nearest" })
    })
  }

  const selectActive = () => {
    const group = modelGroupOptions().find((group) => !group.unavailable && groupKey(group) === store.active)

    if (group) {
      controller.selectGroup(group)

      return
    }

    const item = visibleModels().find((item) => modelKey(item) === store.active)

    if (item) controller.select(item)
  }

  function ModelRows(props: { items: ModelItem[]; mobile?: boolean }) {
    return (
      <SettingsList variant="catalog">
        <For each={props.items}>
          {(item) => (
            <button
              type="button"
              data-component="settings-row"
              data-option-key={modelKey(item)}
              aria-pressed={controller.current() === modelKey(item)}
              class="-mx-4 w-[calc(100%+32px)] px-4 text-start first:rounded-t-lg last:rounded-b-lg hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover focus-visible:outline-none"
              classList={{ "bg-v2-overlay-simple-overlay-hover": store.active === modelKey(item) }}
              onMouseEnter={() => setStore("active", modelKey(item))}
              onMouseLeave={() => setStore("active", "")}
              onClick={() => controller.select(item)}
            >
              <div data-slot="settings-row-copy">
                <div data-slot="settings-row-title" class="flex items-center gap-2">
                  <Tooltip
                    inactive={props.mobile}
                    placement="right-start"
                    gutter={12}
                    openDelay={0}
                    value={<ModelTooltip model={item} latest={item.latest} free={isFree(item)} v2 />}
                  >
                    <span class="min-w-0 truncate">{item.name}</span>
                  </Tooltip>
                  <Show when={isFree(item)}>
                    <Badge class="shrink-0">{language.t("model.tag.free")}</Badge>
                  </Show>
                  <Show when={item.latest}>
                    <Badge class="shrink-0">{language.t("model.tag.latest")}</Badge>
                  </Show>
                </div>
              </div>
              <div data-slot="settings-row-control" class="size-4">
                <Show when={controller.current() === modelKey(item)}>
                  <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
                </Show>
              </div>
            </button>
          )}
        </For>
      </SettingsList>
    )
  }

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div data-slot="model-selector-search" class="shrink-0 pt-px pb-3" classList={{ "px-4": !props.mobile }}>
        <TextInput
          type="search"
          appearance="base"
          class="!w-full self-stretch"
          placeholder={language.t("dialog.model.search.placeholder")}
          value={store.search}
          autofocus={!props.mobile}
          spellcheck={false}
          autocorrect="off"
          autocomplete="off"
          autocapitalize="off"
          onInput={(event) => setSearch(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.altKey || event.metaKey) return

            if (event.key === "ArrowDown") {
              event.preventDefault()
              moveActive(1)

              return
            }

            if (event.key === "ArrowUp") {
              event.preventDefault()
              moveActive(-1)

              return
            }

            if (event.key === "Enter" && !event.isComposing) {
              event.preventDefault()
              selectActive()
            }
          }}
          aria-label={language.t("dialog.model.search.placeholder")}
          showClearButton={!!store.search}
          clearIcon="circle-xmark"
          clearLabel={language.t("common.clear")}
          onClearClick={() => setSearch("")}
        />
      </div>
      <div class="relative min-h-0" classList={{ "flex-1": !props.mobile }}>
        <div
          ref={(element) => (scrollRef = element)}
          class="settings-panel settings-models pt-1 pb-4"
          classList={{ "h-full px-4": !props.mobile, "max-h-[min(360px,40dvh)]": props.mobile }}
        >
          <Show when={modelGroupOptions().length}>
            <section class="settings-section" aria-label={language.t("model.group.title")}>
              <h3 class="pb-2 text-13-medium text-text-base">{language.t("model.group.title")}</h3>
              <SettingsList variant="catalog">
                <For each={modelGroupOptions()}>
                  {(group) => (
                    <button
                      type="button"
                      data-component="settings-row"
                      data-option-key={groupKey(group)}
                      aria-pressed={controller.current() === groupKey(group)}
                      disabled={!!group.unavailable}
                      class="-mx-4 w-[calc(100%+32px)] px-4 text-start first:rounded-t-lg last:rounded-b-lg hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover focus-visible:outline-none disabled:opacity-60"
                      classList={{ "bg-v2-overlay-simple-overlay-hover": store.active === groupKey(group) }}
                      onMouseEnter={() => setStore("active", groupKey(group))}
                      onMouseLeave={() => setStore("active", "")}
                      onClick={() => controller.selectGroup(group)}
                    >
                      <div data-slot="settings-row-copy">
                        <div data-slot="settings-row-title" class="min-w-0 truncate">
                          {group.definition?.name || group.groupID}
                        </div>
                        <div data-slot="settings-row-description">
                          {group.unavailable
                            ? language.t(`model.group.unavailable.${group.unavailable}`)
                            : language.plural("model.group.members", group.definition?.members.length ?? 0)}
                        </div>
                      </div>
                      <div data-slot="settings-row-control" class="size-4">
                        <Show when={controller.current() === groupKey(group)}>
                          <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
                        </Show>
                      </div>
                    </button>
                  )}
                </For>
              </SettingsList>
            </section>
          </Show>
          <Show
            when={models().length > 0 || modelGroupOptions().length > 0}
            fallback={<div class="settings-models-status">{language.t("dialog.model.empty")}</div>}
          >
            <ProviderModelSections
              groups={modelGroups()}
              expanded={expanded}
              disabled={store.search.length > 0}
              onExpandedChange={(key, value) => setStore("collapsed", key, !value)}
              rows={(items) => <ModelRows items={items} mobile={props.mobile} />}
            />
          </Show>
        </div>
      </div>
    </div>
  )
}

type ModelSelectorTriggerProps = Omit<ComponentProps<typeof Popover.Trigger>, "as" | "ref">

type ModelSelectorTrigger = (props: ModelSelectorTriggerProps) => JSX.Element

export function ModelSelectorPopover(props: {
  provider?: string
  model?: ModelState
  unpaid?: boolean
  executionSource?: ExecutionSourceControl
  canSwitchExecutionSource?: boolean
  onOpenExecutionSourceSettings?: () => void
  trigger: ModelSelectorTrigger
  onClose?: () => void
}) {
  const dialog = useDialog()
  const mobile = createMediaQuery("(max-width: 767px)")
  const data = useData()
  const location = useWorkspaceLocation()

  const controller = createModelSelectorController({
    model: props.model,
    provider: () => props.provider,
    onSelect: () => props.onClose?.(),
  })

  const chatgptPlan = () => {
    if (!controller.current()?.startsWith("openai:")) return false

    const connection = data.location.integration
      .list(location().ref)
      ?.find((integration) => integration.id === "openai")
      ?.connections.find((connection) => connection.type === "env" || connection.active !== false)

    return connection?.type === "credential" && connection.method === "oauth"
  }

  const manage = async () => {
    const { DialogManageModels } = await import("./manage")
    void dialog.show(() => <DialogManageModels />)
  }

  const connect = async () => {
    const { DialogConnectProvider } = await import("@/providers/connect/dialog")
    void dialog.show(() => <DialogConnectProvider directory={location().directory} />)
  }

  const selectBuiltinModel = (item: ModelItem) => {
    const currentSource = props.executionSource?.selection()
    if (currentSource && currentSource.source !== "builtin") {
      props.executionSource?.select({ source: "builtin" })
    }
    controller.select(item)
  }

  const selectBuiltinGroup = (group: ModelGroupCurrent) => {
    const currentSource = props.executionSource?.selection()
    if (currentSource && currentSource.source !== "builtin") {
      props.executionSource?.select({ source: "builtin" })
    }
    controller.selectGroup(group)
  }

  return (
    <Show
      when={mobile()}
      fallback={
        <ModelSelectorPopoverView
          trigger={props.trigger}
          models={controller.models}
          groups={controller.groups}
          modelGroups={controller.modelGroups}
          selectGroup={selectBuiltinGroup}
          current={controller.current()}
          chatgptPlan={chatgptPlan()}
          select={selectBuiltinModel}
          executionSource={props.executionSource}
          canSwitchExecutionSource={props.canSwitchExecutionSource}
          onOpenExecutionSourceSettings={props.onOpenExecutionSourceSettings}
          onManage={manage}
          onClose={() => props.onClose?.()}
        />
      }
    >
      <ModelSelectorDrawer
        trigger={props.trigger}
        model={props.model}
        provider={props.provider}
        executionSource={props.executionSource}
        canSwitchExecutionSource={props.canSwitchExecutionSource}
        onOpenExecutionSourceSettings={props.onOpenExecutionSourceSettings}
        onConnect={props.unpaid ? connect : undefined}
        chatgptPlan={chatgptPlan()}
        onClose={() => props.onClose?.()}
        onManage={manage}
      />
    </Show>
  )
}

function ModelSelectorDrawer(props: {
  trigger: ModelSelectorTrigger
  model?: ModelState
  provider?: string
  executionSource?: ExecutionSourceControl
  canSwitchExecutionSource?: boolean
  onOpenExecutionSourceSettings?: () => void
  chatgptPlan?: boolean
  onClose: () => void
  onManage: () => void
  onConnect?: () => void
}) {
  const language = useLanguage()

  const [store, setStore] = createStore<{
    open: boolean
    loaded: boolean
    restoreTrigger: boolean
    viewingTab: string
    externalSearch: string
    externalError?: string
    selectedConnections: Record<string, ExecutionSourceConnection | undefined>
    action?: "select" | "manage" | "connect" | "settings"
  }>({
    open: false,
    loaded: false,
    restoreTrigger: true,
    viewingTab: "builtin",
    externalSearch: "",
    selectedConnections: {},
  })

  let trigger: HTMLDivElement | undefined
  let content: HTMLDivElement | undefined

  const canSwitch = () => props.canSwitchExecutionSource !== false && props.executionSource?.canSwitch?.() !== false
  const canReturnToOmnixa = () => props.executionSource?.canReturnToOmnixa?.() ?? canSwitch()
  const readyExternalSources = createMemo(() => {
    if (!props.executionSource || !canSwitch()) return []
    if (props.executionSource.showInComposer?.() === false) return []
    return props.executionSource.catalog().filter(isExecutionSourceCandidateReady)
  })
  const activeExternalSelection = () => {
    const sel = props.executionSource?.selection()
    return sel && sel.source !== "builtin" ? sel : undefined
  }
  const viewingExternalEntry = createMemo(() => {
    if (store.viewingTab === "builtin") return undefined
    return readyExternalSources().find((item) => item.id === store.viewingTab)
  })

  // Exit open external browsing state immediately if showInComposer turns off, target becomes protected,
  // or the viewed source becomes unavailable/disabled — while preserving any active bound selection.
  createEffect(() => {
    if (store.viewingTab === "builtin") return
    if (!readyExternalSources().some((item) => item.id === store.viewingTab)) {
      setStore({ viewingTab: "builtin", externalSearch: "", externalError: undefined })
    }
  })

  const commitExternalModel = (entry: ExecutionSourceCatalogEntry, modelID: string, modelProvider?: string) => {
    const control = props.executionSource
    if (!control || !canSwitch() || control.showInComposer?.() === false) return false
    const liveEntry = readyExternalSources().find((item) => item.id === entry.id)
    if (!liveEntry) return false
    const resolved = resolveActiveExecutionSourceConnection(
      liveEntry,
      store.selectedConnections[liveEntry.id],
      activeExternalSelection(),
    )
    if (!resolved.ok) {
      setStore("externalError", resolved.reason)
      return false
    }
    setStore("externalError", undefined)
    control.select(
      {
        source: liveEntry.id,
        contributionID: liveEntry.contributionID,
        connection: resolved.connection,
        model: modelID,
        modelProvider,
      },
      { inheritEffort: true },
    )
    setStore({ open: false, action: "select", restoreTrigger: false })
    return true
  }

  const commitExternalCustomModel = (entry: ExecutionSourceCatalogEntry, rawQuery: string) => {
    const resolved = resolveActiveExecutionSourceConnection(
      entry,
      store.selectedConnections[entry.id],
      activeExternalSelection(),
    )
    if (!resolved.ok) {
      setStore("externalError", resolved.reason)
      return false
    }
    if (!canAcceptCustomExecutionSourceModel(entry, resolved.connection)) return false
    const validated = validateCustomExecutionSourceModel(rawQuery)
    if (!validated.ok) {
      setStore("externalError", language.t("composer.executionSource.invalidCustomModel"))
      return false
    }
    return commitExternalModel(entry, validated.value)
  }

  const commitExternalSearch = () => {
    const entry = viewingExternalEntry()
    if (!entry) return
    const query = store.externalSearch.trim()
    const selected = resolveActiveExecutionSourceConnection(
      entry,
      store.selectedConnections[entry.id],
      activeExternalSelection(),
    )
    if (!selected.ok) {
      setStore("externalError", selected.reason)
      return
    }
    const models = executionSourceModels(entry, selected.connection)
    const exact = models.find(
      (item) =>
        !query || item.id.toLowerCase() === query.toLowerCase() || item.name.toLowerCase() === query.toLowerCase(),
    )
    if (exact) {
      commitExternalModel(entry, exact.id, exact.modelProvider)
      return
    }
    const partial = models.find(
      (item) =>
        item.id.toLowerCase().includes(query.toLowerCase()) ||
        item.name.toLowerCase().includes(query.toLowerCase()) ||
        item.modelProvider?.toLowerCase().includes(query.toLowerCase()),
    )
    if (query) {
      if (canAcceptCustomExecutionSourceModel(entry, selected.connection)) {
        commitExternalCustomModel(entry, query)
        return
      }
    }
    if (partial) commitExternalModel(entry, partial.id, partial.modelProvider)
  }

  const openDrawer = () => {
    const active = activeExternalSelection()
    const initialTab =
      active && readyExternalSources().some((item) => item.id === active.source) ? active.source : "builtin"
    setStore({
      open: true,
      loaded: true,
      restoreTrigger: true,
      viewingTab: initialTab,
      externalSearch: "",
      externalError: undefined,
      selectedConnections: {},
    })
  }

  return (
    <>
      <div ref={trigger} class="min-w-0">
        {props.trigger({
          "aria-haspopup": "dialog",
          get "aria-expanded"() {
            return store.open
          },
          onClick: openDrawer,
        })}
      </div>
      <Show when={store.loaded}>
        <Suspense>
          <MobilePanelDrawer
            hideHeader
            title={language.t("dialog.model.select.title")}
            open={store.open}
            onOpenChange={(open) => setStore("open", open)}
            initialFocus={() => content}
            returnFocus={() => trigger?.querySelector("button") ?? undefined}
            onFinalFocus={(event) => {
              if (!store.restoreTrigger) event.preventDefault()
            }}
            onContentPresentChange={(present) => {
              if (present) return
              const action = store.action
              setStore("action", undefined)

              if (action === "manage") {
                props.onManage()

                return
              }

              if (action === "connect") {
                props.onConnect?.()

                return
              }

              if (action === "settings") {
                props.onOpenExecutionSourceSettings?.()

                return
              }

              if (action === "select") queueMicrotask(props.onClose)
            }}
          >
            <div
              ref={content}
              tabIndex={-1}
              data-slot="model-selector-drawer"
              class="flex min-h-0 flex-col gap-2 outline-none"
            >
              <Show when={readyExternalSources().length > 0}>
                <ExecutionSourceSegmentTabs
                  sources={readyExternalSources()}
                  activeTab={store.viewingTab}
                  onSelectTab={(tab) => setStore({ viewingTab: tab, externalSearch: "", externalError: undefined })}
                />
              </Show>
              <Show
                when={store.viewingTab === "builtin"}
                fallback={
                  <Show when={props.executionSource}>
                    {(control) => (
                      <div class="flex min-h-0 flex-col gap-1 px-2">
                        <div class="flex items-center gap-1.5">
                          <TextInput
                            class="flex-1"
                            value={store.externalSearch}
                            onInput={(event) =>
                              setStore({ externalSearch: event.currentTarget.value, externalError: undefined })
                            }
                            onKeyDown={(event) => {
                              if (event.key !== "Enter" || event.isComposing) return
                              event.preventDefault()
                              event.stopPropagation()
                              commitExternalSearch()
                            }}
                            placeholder={language.t("composer.executionSource.searchPlaceholder")}
                            aria-label={language.t("composer.executionSource.searchPlaceholder")}
                            showClearButton={!!store.externalSearch}
                            clearIcon="circle-xmark"
                            clearLabel={language.t("common.clear")}
                            onClearClick={() => setStore({ externalSearch: "", externalError: undefined })}
                          />
                          <ExecutionSourceRefreshButton control={control()} />
                        </div>
                        <div class="max-h-[min(360px,40dvh)] overflow-y-auto">
                          <ExecutionSourceExternalPanel
                            control={control()}
                            entry={viewingExternalEntry()}
                            sourceID={store.viewingTab}
                            search={store.externalSearch}
                            selectedConnection={store.selectedConnections[store.viewingTab]}
                            commitError={store.externalError}
                            canReturnToOmnixa={canReturnToOmnixa()}
                            onSelectConnection={(connection) => {
                              setStore("selectedConnections", store.viewingTab, connection)
                              setStore("externalError", undefined)
                            }}
                            onCommitModel={(modelID, modelProvider) => {
                              const entry = viewingExternalEntry()
                              if (entry) commitExternalModel(entry, modelID, modelProvider)
                            }}
                            onCommitCustomModel={() => {
                              const entry = viewingExternalEntry()
                              if (entry) commitExternalCustomModel(entry, store.externalSearch)
                            }}
                            onReturnToOmnixa={() => {
                              control().select({ source: "builtin" })
                              setStore({ open: false, action: "select", restoreTrigger: false })
                            }}
                            onOpenSettings={
                              props.onOpenExecutionSourceSettings
                                ? () => setStore({ open: false, action: "settings", restoreTrigger: false })
                                : undefined
                            }
                          />
                        </div>
                      </div>
                    )}
                  </Show>
                }
              >
                <Show
                  when={
                    props.executionSource &&
                    activeExternalSelection() &&
                    !readyExternalSources().some((item) => item.id === activeExternalSelection()?.source)
                  }
                >
                  <div class="mx-3 flex flex-col gap-1.5 rounded-md border border-v2-border-border-muted bg-v2-background-bg-layer-02 px-3 py-2 text-12-regular text-v2-text-text-muted">
                    <span>
                      {(() => {
                        const blocked = props.executionSource?.sendBlockReason?.()
                        if (blocked === "checking") return language.t("composer.executionSource.protectionChecking")
                        if (blocked === "error") return language.t("composer.executionSource.protectionError")
                        return (
                          props.executionSource?.unavailableReason() ??
                          `${executionSourceShortLabel(props.executionSource?.entry(), activeExternalSelection()?.source, language.t)} · ${activeExternalSelection()?.model ?? language.t("composer.executionSource.effort.default")}`
                        )
                      })()}
                    </span>
                    <div class="flex flex-wrap items-center gap-1.5">
                      <Show
                        when={
                          props.executionSource?.protectionStatus?.() === "error" &&
                          props.executionSource?.retryProtectionCheck
                        }
                      >
                        <Button
                          type="button"
                          variant="outline"
                          size="small"
                          data-action="retry-execution-source-protection"
                          onClick={() => void props.executionSource?.retryProtectionCheck?.()}
                        >
                          {language.t("composer.executionSource.retry")}
                        </Button>
                      </Show>
                      <Show when={canReturnToOmnixa()}>
                        <Button
                          type="button"
                          variant="outline"
                          size="small"
                          data-action="return-to-omnixa"
                          onClick={() => {
                            props.executionSource?.select({ source: "builtin" })
                            setStore({ open: false, action: "select", restoreTrigger: false })
                          }}
                        >
                          {language.t("composer.executionSource.returnToOmnixa")}
                        </Button>
                      </Show>
                      <Show when={props.onOpenExecutionSourceSettings}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="small"
                          data-action="open-execution-source-settings"
                          onClick={() => setStore({ open: false, action: "settings", restoreTrigger: false })}
                        >
                          {language.t("composer.executionSource.openSettings")}
                        </Button>
                      </Show>
                    </div>
                  </div>
                </Show>
                <div class="flex min-h-0 flex-col">
                  <ModelList
                    mobile
                    open={store.open}
                    model={props.model}
                    provider={props.provider}
                    onSelect={() => {
                      if (activeExternalSelection()) props.executionSource?.select({ source: "builtin" })
                      setStore({ open: false, action: "select", restoreTrigger: false })
                    }}
                  />
                </div>
                <div data-slot="model-selector-actions" class="flex flex-col gap-2">
                  <Button
                    variant="ghost"
                    class="w-full !h-10 !justify-start"
                    icon="outline-sliders"
                    onClick={() => setStore({ open: false, action: "manage", restoreTrigger: false })}
                  >
                    {language.t("dialog.model.manage")}
                  </Button>
                  <Show when={props.onConnect}>
                    <Button
                      variant="ghost"
                      class="w-full !h-10 !justify-start"
                      icon="plus"
                      onClick={() => setStore({ open: false, action: "connect", restoreTrigger: false })}
                    >
                      {language.t("command.provider.connect")}
                    </Button>
                  </Show>
                  <Show when={props.chatgptPlan}>
                    <div class="flex min-h-10 items-center gap-2 border-t border-v2-border-border-muted px-3 py-2 text-[13px] leading-5 text-v2-text-text-base">
                      <ProviderModelIcon provider={{ id: "openai", name: "OpenAI" }} class="shrink-0" />
                      <span class="min-w-0 flex-1 truncate">{language.t("dialog.model.chatgptPlan")}</span>
                      <ExternalLink
                        href="https://chatgpt.com/settings/usage"
                        class="flex shrink-0 items-center gap-1 rounded-sm text-v2-text-text-muted no-underline hover:text-v2-text-text-base focus-visible:outline focus-visible:outline-2"
                      >
                        {language.t("dialog.model.chatgptManageUsage")}
                        <Icon name="arrow-up-right" size="small" />
                      </ExternalLink>
                    </div>
                  </Show>
                </div>
              </Show>
            </div>
          </MobilePanelDrawer>
        </Suspense>
      </Show>
    </>
  )
}

function createModelSelectorController(input: {
  provider: () => string | undefined
  model?: ModelState
  onSelect: () => void
}) {
  const model = input.model ?? useLocal().model

  const allModels = createMemo(() =>
    model
      .list()
      .filter((item) => model.visible({ modelID: item.id, providerID: item.provider.id }))
      .filter((item) => (input.provider() ? item.provider.id === input.provider() : true)),
  )

  return {
    all: () => model.list().filter((item) => (input.provider() ? item.provider.id === input.provider() : true)),
    modelGroups: (search: string) =>
      input.provider()
        ? []
        : model
            .groups()
            .filter((group) =>
              matchesModelSearch(search.trim(), [group.definition?.name ?? group.groupID, group.groupID]),
            )
            .sort((a, b) => (a.definition?.name ?? a.groupID).localeCompare(b.definition?.name ?? b.groupID)),
    models: (search: string) => {
      const query = search.trim()

      const filtered = query
        ? allModels().filter((item) => matchesModelSearch(query, [item.name, item.id, item.provider.name]))
        : allModels()

      return [...filtered].sort((a, b) => a.name.localeCompare(b.name))
    },
    groups: (models: ModelItem[]) => {
      const byProvider = new Map<string, ModelItem[]>()

      for (const item of models) {
        byProvider.set(item.provider.id, [...(byProvider.get(item.provider.id) ?? []), item])
      }

      return Array.from(byProvider, ([category, items]) => ({ category, items })).sort(sortModelGroups)
    },
    current: () => {
      const value = model.identity?.() ?? model.current()

      if (!value) return

      return "type" in value && value.type === "group"
        ? groupKey(value)
        : selectionKey({ providerID: value.provider.id, modelID: value.id })
    },
    select: (item: ModelItem) => {
      model.set({ modelID: item.id, providerID: item.provider.id }, { recent: true })
      input.onSelect()
    },
    selectGroup: (group: ModelGroupCurrent) => {
      if (group.unavailable) return
      model.set({ type: "group", groupID: group.groupID }, { recent: true })
      input.onSelect()
    },
  }
}

export function ModelSelectorPopoverView(props: {
  trigger: ModelSelectorTrigger
  models: (search: string) => ModelItem[]
  groups: (models: ModelItem[]) => { category: string; items: ModelItem[] }[]
  modelGroups?: (search: string) => ModelGroupCurrent[]
  current: string | undefined
  chatgptPlan?: boolean
  executionSource?: ExecutionSourceControl
  canSwitchExecutionSource?: boolean
  onOpenExecutionSourceSettings?: () => void
  select: (item: ModelItem) => void
  selectGroup?: (group: ModelGroupCurrent) => void
  onManage: () => void
  onClose: () => void
}) {
  const language = useLanguage()
  const [store, setStore] = createStore<{
    open: boolean
    search: string
    active: string
    viewingTab: string
    externalError?: string
    selectedConnections: Record<string, ExecutionSourceConnection | undefined>
  }>({ open: false, search: "", active: "", viewingTab: "builtin", selectedConnections: {} })
  let searchRef: HTMLInputElement | undefined
  let contentRef: HTMLDivElement | undefined
  const dismiss = createMenuDismissController(() => contentRef)

  const canSwitch = () => props.canSwitchExecutionSource !== false && props.executionSource?.canSwitch?.() !== false
  const canReturnToOmnixa = () => props.executionSource?.canReturnToOmnixa?.() ?? canSwitch()
  const readyExternalSources = createMemo(() => {
    if (!props.executionSource || !canSwitch()) return []
    if (props.executionSource.showInComposer?.() === false) return []
    return props.executionSource.catalog().filter(isExecutionSourceCandidateReady)
  })
  const activeExternalSelection = () => {
    const sel = props.executionSource?.selection()
    return sel && sel.source !== "builtin" ? sel : undefined
  }
  const showTabs = () => readyExternalSources().length > 0
  const viewingExternalEntry = createMemo(() => {
    if (store.viewingTab === "builtin") return undefined
    return readyExternalSources().find((item) => item.id === store.viewingTab)
  })

  // Exit open external browsing state immediately if showInComposer turns off, target becomes protected,
  // or the viewed source becomes unavailable/disabled — while preserving any active bound selection.
  createEffect(() => {
    if (store.viewingTab === "builtin") return
    if (!readyExternalSources().some((item) => item.id === store.viewingTab)) {
      setStore({ viewingTab: "builtin", search: "", externalError: undefined })
    }
  })

  const models = createMemo(() => props.models(store.search))
  const modelGroupOptions = () => props.modelGroups?.(store.search) ?? []
  const groups = createMemo(() => props.groups(models()))

  const keys = () => [
    ...modelGroupOptions()
      .filter((group) => !group.unavailable)
      .map(groupKey),
    ...groups().flatMap((group) => group.items.map(modelKey)),
    manageKey,
  ]

  const initialActive = () => {
    const selected = props.current
    const options = keys()

    if (selected && options.includes(selected)) return selected

    return options[0] ?? ""
  }

  const activeItem = () =>
    store.active ? contentRef?.querySelector<HTMLElement>(`[data-option-key="${CSS.escape(store.active)}"]`) : undefined

  const setOpen = (open: boolean) => {
    if (open) {
      dismiss.allowTriggerRestore()
      const active = activeExternalSelection()
      const initialTab =
        active && readyExternalSources().some((item) => item.id === active.source) ? active.source : "builtin"
      setStore({
        open: true,
        active: initialActive(),
        viewingTab: initialTab,
        search: "",
        externalError: undefined,
        selectedConnections: {},
      })
      setTimeout(() =>
        requestAnimationFrame(() => {
          searchRef?.focus()
          activeItem()?.scrollIntoView({ block: "nearest" })
        }),
      )

      return
    }

    setStore({
      open: false,
      search: "",
      active: "",
      viewingTab: "builtin",
      externalError: undefined,
      selectedConnections: {},
    })
  }

  const selectModel = (item: ModelItem) => {
    dismiss.preventTriggerRestore()
    setOpen(false)
    dismiss.afterClose(() => props.select(item))
  }

  const manage = () => {
    dismiss.preventTriggerRestore()
    setOpen(false)
    dismiss.afterClose(props.onManage)
  }

  const openExecutionSourceSettings = () => {
    if (!props.onOpenExecutionSourceSettings) return
    dismiss.preventTriggerRestore()
    setOpen(false)
    dismiss.afterClose(() => props.onOpenExecutionSourceSettings?.())
  }

  const closeAfterExternalSelection = () => {
    dismiss.preventTriggerRestore()
    setOpen(false)
    dismiss.afterClose(() => {
      if (!store.open) props.onClose()
    })
  }

  const commitExternalModel = (entry: ExecutionSourceCatalogEntry, modelID: string, modelProvider?: string) => {
    const control = props.executionSource
    if (!control || !canSwitch() || control.showInComposer?.() === false) return false
    const liveEntry = readyExternalSources().find((item) => item.id === entry.id)
    if (!liveEntry) return false
    const resolved = resolveActiveExecutionSourceConnection(
      liveEntry,
      store.selectedConnections[liveEntry.id],
      activeExternalSelection(),
    )
    if (!resolved.ok) {
      setStore("externalError", resolved.reason)
      return false
    }
    setStore("externalError", undefined)
    control.select(
      {
        source: liveEntry.id,
        contributionID: liveEntry.contributionID,
        connection: resolved.connection,
        model: modelID,
        modelProvider,
      },
      { inheritEffort: true },
    )
    closeAfterExternalSelection()
    return true
  }

  const commitExternalCustomModel = (entry: ExecutionSourceCatalogEntry, rawQuery: string) => {
    const resolved = resolveActiveExecutionSourceConnection(
      entry,
      store.selectedConnections[entry.id],
      activeExternalSelection(),
    )
    if (!resolved.ok) {
      setStore("externalError", resolved.reason)
      return false
    }
    if (!canAcceptCustomExecutionSourceModel(entry, resolved.connection)) return false
    const validated = validateCustomExecutionSourceModel(rawQuery)
    if (!validated.ok) {
      setStore("externalError", language.t("composer.executionSource.invalidCustomModel"))
      return false
    }
    return commitExternalModel(entry, validated.value)
  }

  const selectActive = () => {
    if (store.viewingTab !== "builtin") {
      const entry = viewingExternalEntry()
      if (!entry) return
      const query = store.search.trim()
      const selected = resolveActiveExecutionSourceConnection(
        entry,
        store.selectedConnections[entry.id],
        activeExternalSelection(),
      )
      if (!selected.ok) {
        setStore("externalError", selected.reason)
        return
      }
      const models = executionSourceModels(entry, selected.connection)
      const exact = models.find(
        (item) =>
          !query || item.id.toLowerCase() === query.toLowerCase() || item.name.toLowerCase() === query.toLowerCase(),
      )
      if (exact) {
        commitExternalModel(entry, exact.id, exact.modelProvider)
        return
      }
      const partial = models.find(
        (item) =>
          item.id.toLowerCase().includes(query.toLowerCase()) ||
          item.name.toLowerCase().includes(query.toLowerCase()) ||
          item.modelProvider?.toLowerCase().includes(query.toLowerCase()),
      )
      if (query) {
        if (canAcceptCustomExecutionSourceModel(entry, selected.connection)) {
          commitExternalCustomModel(entry, query)
          return
        }
      }
      if (partial) commitExternalModel(entry, partial.id, partial.modelProvider)
      return
    }

    const group = modelGroupOptions().find((group) => !group.unavailable && groupKey(group) === store.active)

    if (group) {
      dismiss.preventTriggerRestore()
      setOpen(false)
      dismiss.afterClose(() => props.selectGroup?.(group))

      return
    }

    const item = models().find((item) => modelKey(item) === store.active)

    if (item) {
      selectModel(item)

      return
    }

    if (store.active === manageKey) manage()
  }

  const moveActive = (delta: number) => {
    const options = keys()

    if (options.length === 0) return
    const index = options.indexOf(store.active)
    const start = index === -1 ? 0 : index
    setStore("active", options[(start + delta + options.length) % options.length])
    queueMicrotask(() => activeItem()?.scrollIntoView({ block: "nearest" }))
  }

  const setSearch = (value: string) => {
    const group = props.modelGroups?.(value).find((group) => !group.unavailable)
    const first = props.models(value)[0]
    setStore({
      search: value,
      externalError: undefined,
      active: group ? groupKey(group) : first ? modelKey(first) : manageKey,
    })
  }

  createEffect(() => {
    if (!store.open) return
    createEventListener(
      document,
      "keydown",
      (event: KeyboardEvent) => handleDocumentSearchKeydown(searchRef, event, store.search, setSearch),
      true,
    )
  })

  return (
    <Menu open={store.open} modal={false} placement="top-start" gutter={6} onOpenChange={setOpen}>
      <Menu.Trigger as={props.trigger} />
      <Menu.Portal>
        <Menu.Content
          ref={(element: HTMLDivElement) => (contentRef = element)}
          class="w-[284px] max-w-[calc(100vw-16px)] overflow-hidden rounded-md border-0 bg-v2-background-bg-layer-01 !p-0 shadow-[var(--v2-elevation-floating)] focus:outline-none"
          classList={{
            "!w-[348px]": showTabs() || Boolean(activeExternalSelection()),
            "!w-[320px]": !showTabs() && !activeExternalSelection() && Boolean(props.chatgptPlan),
          }}
          onPointerDownOutside={dismiss.preventTriggerRestore}
          onFocusOutside={dismiss.preventTriggerRestore}
          onCloseAutoFocus={dismiss.onCloseAutoFocus}
        >
          <div class="flex flex-col p-0.5">
            <div class="flex h-7 items-center gap-2 rounded-sm pl-3 pr-1 text-v2-icon-icon-muted">
              <Icon name="magnifying-glass" size="small" class="shrink-0" />
              <input
                ref={(el) => (searchRef = el)}
                value={store.search}
                placeholder={
                  store.viewingTab === "builtin"
                    ? language.t("dialog.model.search.placeholder")
                    : language.t("composer.executionSource.searchPlaceholder")
                }
                class="h-7 min-w-0 flex-1 border-0 bg-transparent text-[13px] font-[440] leading-5 tracking-[-0.04px] text-v2-text-text-base outline-none placeholder:text-v2-text-text-faint"
                spellcheck={false}
                autocorrect="off"
                autocomplete="off"
                autocapitalize="off"
                onInput={(event) => setSearch(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Tab") return
                  event.stopPropagation()

                  if (event.key === "Escape") {
                    event.preventDefault()
                    dismiss.preventTriggerRestore()
                    setOpen(false)
                    dismiss.afterClose(() => {
                      if (!store.open) props.onClose()
                    })

                    return
                  }

                  if (event.altKey || event.metaKey) return

                  if (event.key === "ArrowDown" && store.viewingTab === "builtin") {
                    event.preventDefault()
                    moveActive(1)

                    return
                  }

                  if (event.key === "ArrowUp" && store.viewingTab === "builtin") {
                    event.preventDefault()
                    moveActive(-1)

                    return
                  }

                  if (event.key === "Enter" && !event.isComposing) {
                    event.preventDefault()
                    selectActive()
                  }
                }}
              />
              <Show when={store.search.trim()}>
                <IconButton
                  type="button"
                  icon={<Icon name="circle-xmark" />}
                  variant="ghost"
                  size="small"
                  class="size-5 shrink-0"
                  onPointerDown={(event: Parameters<JSX.EventHandler<HTMLButtonElement, PointerEvent>>[0]) =>
                    event.preventDefault()
                  }
                  onClick={() => setSearch("")}
                  aria-label={language.t("common.clear")}
                />
              </Show>
              <Show when={props.executionSource}>
                {(control) => (
                  <Show when={showTabs() || Boolean(activeExternalSelection())}>
                    <ExecutionSourceRefreshButton control={control()} />
                  </Show>
                )}
              </Show>
            </div>
          </div>
          <div class="h-px bg-v2-border-border-muted" />
          <Show when={showTabs()}>
            <ExecutionSourceSegmentTabs
              sources={readyExternalSources()}
              activeTab={store.viewingTab}
              onSelectTab={(tab) => {
                setStore({ viewingTab: tab, search: "", externalError: undefined })
                setTimeout(() => searchRef?.focus())
              }}
            />
          </Show>
          <Show
            when={store.viewingTab === "builtin"}
            fallback={
              <Show when={props.executionSource}>
                {(control) => (
                  <>
                    <ScrollView data-slot="model-selector-scroll" class="max-h-[260px] min-h-0">
                      <ExecutionSourceExternalPanel
                        control={control()}
                        entry={viewingExternalEntry()}
                        sourceID={store.viewingTab}
                        search={store.search}
                        selectedConnection={store.selectedConnections[store.viewingTab]}
                        commitError={store.externalError}
                        canReturnToOmnixa={canReturnToOmnixa()}
                        onSelectConnection={(connection) => {
                          setStore("selectedConnections", store.viewingTab, connection)
                          setStore("externalError", undefined)
                        }}
                        onCommitModel={(modelID, modelProvider) => {
                          const entry = viewingExternalEntry()
                          if (entry) commitExternalModel(entry, modelID, modelProvider)
                        }}
                        onCommitCustomModel={() => {
                          const entry = viewingExternalEntry()
                          if (entry) commitExternalCustomModel(entry, store.search)
                        }}
                        onReturnToOmnixa={() => {
                          control().select({ source: "builtin" })
                          closeAfterExternalSelection()
                        }}
                        onOpenSettings={props.onOpenExecutionSourceSettings ? openExecutionSourceSettings : undefined}
                      />
                    </ScrollView>
                    <Show when={props.onOpenExecutionSourceSettings}>
                      <div class="h-px bg-v2-border-border-muted" />
                      <div class="flex flex-col p-0.5">
                        <Menu.Item onSelect={openExecutionSourceSettings}>
                          <Icon name="outline-sliders" size="small" />
                          <span class="min-w-0 flex-1 truncate leading-5">
                            {language.t("composer.executionSource.openSettings")}
                          </span>
                        </Menu.Item>
                      </div>
                    </Show>
                  </>
                )}
              </Show>
            }
          >
            <Show
              when={
                props.executionSource &&
                activeExternalSelection() &&
                !readyExternalSources().some((item) => item.id === activeExternalSelection()?.source)
              }
            >
              <div class="mx-2 mt-2 flex flex-col gap-1.5 rounded-md border border-v2-border-border-muted bg-v2-background-bg-layer-02 px-2.5 py-2 text-12-regular text-v2-text-text-muted">
                <span>
                  {(() => {
                    const blocked = props.executionSource?.sendBlockReason?.()
                    if (blocked === "checking") return language.t("composer.executionSource.protectionChecking")
                    if (blocked === "error") return language.t("composer.executionSource.protectionError")
                    return (
                      props.executionSource?.unavailableReason() ??
                      `${executionSourceShortLabel(props.executionSource?.entry(), activeExternalSelection()?.source, language.t)} · ${activeExternalSelection()?.model ?? language.t("composer.executionSource.effort.default")}`
                    )
                  })()}
                </span>
                <div class="flex flex-wrap items-center gap-1.5">
                  <Show
                    when={
                      props.executionSource?.protectionStatus?.() === "error" &&
                      props.executionSource?.retryProtectionCheck
                    }
                  >
                    <Button
                      type="button"
                      variant="outline"
                      size="small"
                      data-action="retry-execution-source-protection"
                      onClick={() => void props.executionSource?.retryProtectionCheck?.()}
                    >
                      {language.t("composer.executionSource.retry")}
                    </Button>
                  </Show>
                  <Show when={canReturnToOmnixa()}>
                    <Button
                      type="button"
                      variant="outline"
                      size="small"
                      data-action="return-to-omnixa"
                      onClick={() => {
                        props.executionSource?.select({ source: "builtin" })
                        closeAfterExternalSelection()
                      }}
                    >
                      {language.t("composer.executionSource.returnToOmnixa")}
                    </Button>
                  </Show>
                  <Show when={props.onOpenExecutionSourceSettings}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="small"
                      data-action="open-execution-source-settings"
                      onClick={openExecutionSourceSettings}
                    >
                      {language.t("composer.executionSource.openSettings")}
                    </Button>
                  </Show>
                </div>
              </div>
            </Show>
            <ScrollView data-slot="model-selector-scroll" class="max-h-[220px] min-h-0">
              <div class="flex flex-col p-0.5 pt-0">
                <Show when={modelGroupOptions().length}>
                  <Menu.Group>
                    <Menu.GroupLabel class="px-3">{language.t("model.group.title")}</Menu.GroupLabel>
                    <Menu.RadioGroup value={props.current}>
                      <For each={modelGroupOptions()}>
                        {(group) => (
                          <Menu.RadioItem
                            value={groupKey(group)}
                            data-option-key={groupKey(group)}
                            disabled={!!group.unavailable}
                            data-selected-model={props.current === groupKey(group) ? true : undefined}
                            class="w-full"
                            classList={{ "!bg-v2-overlay-simple-overlay-hover": store.active === groupKey(group) }}
                            onMouseEnter={() => setStore("active", groupKey(group))}
                            onSelect={() => {
                              dismiss.preventTriggerRestore()
                              setOpen(false)
                              dismiss.afterClose(() => props.selectGroup?.(group))
                            }}
                          >
                            <span class="flex min-w-0 flex-col">
                              <span class="truncate">{group.definition?.name || group.groupID}</span>
                              <Show when={group.unavailable}>
                                <span class="text-12-regular text-text-weak">
                                  {language.t(`model.group.unavailable.${group.unavailable}`)}
                                </span>
                              </Show>
                            </span>
                          </Menu.RadioItem>
                        )}
                      </For>
                    </Menu.RadioGroup>
                  </Menu.Group>
                </Show>
                <Show
                  when={models().length > 0 || modelGroupOptions().length > 0}
                  fallback={
                    <div class="flex h-12 items-center px-3 text-[13px] font-[440] leading-5 tracking-[-0.04px] text-v2-text-text-faint">
                      {language.t("dialog.model.empty")}
                    </div>
                  }
                >
                  <For each={groups()}>
                    {(group) => (
                      <Menu.Group>
                        <Menu.GroupLabel class="gap-2 px-3">
                          <span class="min-w-0 truncate">{group.items[0].provider.name}</span>
                        </Menu.GroupLabel>
                        <Menu.RadioGroup value={props.current}>
                          <For each={group.items}>
                            {(item) => (
                              <Tooltip
                                class="w-full"
                                placement="right-start"
                                gutter={6}
                                openDelay={0}
                                value={<ModelTooltip model={item} latest={item.latest} free={isFree(item)} v2 />}
                              >
                                <Menu.RadioItem
                                  value={modelKey(item)}
                                  data-option-key={modelKey(item)}
                                  data-selected-model={props.current === modelKey(item) ? true : undefined}
                                  class="scroll-my-6 w-full"
                                  classList={{ "!bg-v2-overlay-simple-overlay-hover": store.active === modelKey(item) }}
                                  onMouseEnter={() => {
                                    setStore("active", modelKey(item))
                                    setTimeout(() => searchRef?.focus())
                                  }}
                                  onSelect={() => selectModel(item)}
                                >
                                  <span class="min-w-0 truncate leading-5">{item.name}</span>
                                  <Show when={isFree(item)}>
                                    <Badge class="shrink-0">{language.t("model.tag.free")}</Badge>
                                  </Show>
                                  <Show when={item.latest}>
                                    <Badge class="shrink-0">{language.t("model.tag.latest")}</Badge>
                                  </Show>
                                </Menu.RadioItem>
                              </Tooltip>
                            )}
                          </For>
                        </Menu.RadioGroup>
                      </Menu.Group>
                    )}
                  </For>
                </Show>
              </div>
            </ScrollView>
            <div class="h-px bg-v2-border-border-muted" />
            <div class="flex flex-col p-0.5">
              <Menu.Item
                data-option-key={manageKey}
                classList={{ "!bg-v2-overlay-simple-overlay-hover": store.active === manageKey }}
                onMouseEnter={() => {
                  setStore("active", manageKey)
                  setTimeout(() => searchRef?.focus())
                }}
                onSelect={manage}
              >
                <Icon name="outline-sliders" size="small" />
                <span class="min-w-0 flex-1 truncate leading-5">{language.t("dialog.model.manage")}</span>
              </Menu.Item>
            </div>
            <Show when={props.chatgptPlan}>
              <div class="h-px bg-v2-border-border-muted" />
              <div class="flex min-h-10 items-center gap-2 px-3 py-2 text-[13px] leading-5 text-v2-text-text-base">
                <ProviderModelIcon provider={{ id: "openai", name: "OpenAI" }} class="shrink-0" />
                <span class="min-w-0 flex-1 truncate">{language.t("dialog.model.chatgptPlan")}</span>
                <ExternalLink
                  href="https://chatgpt.com/settings/usage"
                  class="flex shrink-0 items-center gap-1 rounded-sm text-v2-text-text-muted no-underline hover:text-v2-text-text-base focus-visible:outline focus-visible:outline-2"
                >
                  {language.t("dialog.model.chatgptManageUsage")}
                  <Icon name="arrow-up-right" size="small" />
                </ExternalLink>
              </div>
            </Show>
          </Show>
        </Menu.Content>
      </Menu.Portal>
    </Menu>
  )
}

export const DialogSelectModel: Component<{ provider?: string; model?: ModelState }> = (props) => {
  const dialog = useDialog()
  const language = useLanguage()
  const local = useLocal()
  const directory = () => decode64(local.slug())

  const provider = () => {
    void import("@/providers/connect/dialog").then((x) => {
      void dialog.show(() => <x.DialogConnectProvider directory={directory()} />)
    })
  }

  const manage = () => {
    void import("./manage").then((x) => {
      dialog.show(() => <x.DialogManageModels />)
    })
  }

  return (
    <Dialog size="large" variant="settings">
      <DialogHeader hideClose closeLabel={language.t("common.close")}>
        <DialogTitleGroup title={language.t("dialog.model.select.title")} />
        <Button icon="plus" onClick={provider}>
          {language.t("command.provider.connect")}
        </Button>
      </DialogHeader>
      <DialogBody class="flex min-h-0 flex-1 flex-col">
        <ModelList provider={props.provider} model={props.model} onSelect={() => dialog.close()} />
        <div class="shrink-0 border-t border-v2-border-border-muted px-4 py-3">
          <button
            type="button"
            class="flex h-9 w-full items-center gap-2 rounded-md px-3 text-left text-[13px] font-[530] leading-text-compact tracking-[-0.04px] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover focus-visible:outline-none"
            onClick={manage}
          >
            <Icon name="outline-sliders" size="small" />
            <span class="min-w-0 flex-1 truncate">{language.t("dialog.model.manage")}</span>
          </button>
        </div>
      </DialogBody>
    </Dialog>
  )
}
