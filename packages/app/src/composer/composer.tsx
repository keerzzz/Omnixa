import { Show, createMemo, type JSX } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { Button } from "@omnixa/ui/button"
import { useDialog } from "@omnixa/ui/context/dialog"
import { Icon } from "@omnixa/ui/icon"
import { Keybind } from "@omnixa/ui/keybind"
import { ProviderModelIcon } from "@/providers/models/provider-group"
import { ExecutionSourceIcon } from "@/providers/models/execution-source-icon"
import {
  findSelectedModelDescriptor,
  executionSourceSnapshot,
  formatExecutionSourceTriggerLabel,
  isExecutionSourceCandidateReady,
  type ExecutionSourceControl,
} from "@/providers/models/execution-source-helpers"
import { Tooltip } from "@omnixa/ui/tooltip"
import type { ComposerTarget, ComposerToolbarTarget } from "@omnixa/gui-extensions/sdk"
import { ComposerEditor, ComposerEditorAddMenu, ComposerEditorAddMenuItem } from "./editor/editor"
import { ModelSelectorPopover } from "@/providers/models/select-dialog"
import { DialogSelectModelUnpaid } from "@/providers/models/unpaid"
import { formatKeybind, useCommand } from "@/shell/commands/command"
import { useLanguage } from "@/runtime/i18n/language"
import { useOptionalSettingsSurface } from "@/settings/surface"
import { useData } from "@/runtime/server/current"
import { useWorkspaceLocation } from "@/workspaces/location"
import { useTabs } from "@/shell/tabs/tabs"
import { ModelOverrideDialog } from "@/providers/credentials/model-override-dialog"
import type { ComposerModel } from "./model"
import { ComposerSourceStatusFallback } from "./execution-source-control"
import { ComposerToolbarSlot, useComposerHost, useComposerSlotActive } from "./toolbar-slot"

export function Composer(props: {
  class?: string
  model: ComposerModel
  target: ComposerTarget
  borderUnderlay?: boolean
  readOnly?: boolean
  suggestionBoundary?: () => HTMLElement | undefined
  tools?: JSX.Element
}) {
  const dialog = useDialog()
  const command = useCommand()
  const language = useLanguage()
  const settingsSurface = useOptionalSettingsSurface()
  const hosted = useComposerHost()
  const modelSlotActive = useComposerSlotActive("session.composer.model")
  const selectedModel = () => props.model.model.selection.identity?.() ?? props.model.model.selection.current()
  const activeExecutionSource = () => props.model.executionSource?.selection()

  const externalExecutionSelected = () =>
    Boolean(activeExecutionSource() && activeExecutionSource()?.source !== "builtin")

  const unavailableVariant = () =>
    externalExecutionSelected() ? undefined : props.model.model.selection.variant.unavailable?.()

  const canSwitchExecutionSource = () => props.model.executionSource?.canSwitch?.() ?? true
  const serverKey = () => (props.target.kind === "session" ? props.target.session.server.id : props.target.server)

  const openExecutionSourceSettings = settingsSurface
    ? () => {
        const key = serverKey()

        if (key) {
          settingsSurface.openServer(key, "extensions", "execution-sources")

          return
        }

        settingsSurface.open("extensions", "execution-sources")
      }
    : undefined

  const fallbackSourceLabel = () => {
    const selection = activeExecutionSource()

    if (selection && selection.source !== "builtin") {
      return formatExecutionSourceTriggerLabel(selection, props.model.executionSource?.entry())
    }

    return selectedModel()?.name ?? "Omnixa"
  }

  // The host's own model control for this Composer, created once. A contribution renders this same element through
  // `modelControl`, so the popover, the unpaid dialog, the drawer, the group label, and focus restoration all stay
  // the host's behavior, bound to this Composer's selection: a side chat's control can never act on another Session.
  // Creating it per call would rebuild the popover on every render and lose its focus restoration.
  const hostModelControl = (
    <ComposerModelControl
      loading={props.model.model.loading}
      paid={props.model.model.paid}
      title={language.t("command.model.choose")}
      keybind={command.keybindParts("model.choose")}
      model={props.model.model.selection}
      executionSource={props.model.executionSource}
      canSwitchExecutionSource={canSwitchExecutionSource()}
      onOpenExecutionSourceSettings={openExecutionSourceSettings}
      provider={(() => {
        const selected = selectedModel()

        return selected && "provider" in selected ? selected.provider : undefined
      })()}
      modelName={(() => {
        const selected = selectedModel()

        return selected && "type" in selected
          ? language.t("model.group.selection", { name: selected.name })
          : (selected?.name ?? language.t("dialog.model.select.title"))
      })()}
      unavailable={props.model.model.selection.identity?.()?.unavailable}
      onClose={props.model.restoreFocus}
      onUnpaidClick={() => dialog.show(() => <DialogSelectModelUnpaid model={props.model.model.selection} />)}
    />
  )

  const toolbar = () =>
    composerToolbar(props.model, props.target, () => hostModelControl, command.keybind("file.attach"))

  return (
    <div class="flex flex-col gap-3">
      <ComposerEditor
        controller={props.model}
        borderUnderlay={props.borderUnderlay}
        readOnly={props.readOnly}
        class={props.class}
        modelControlsVisible={!props.model.model.loading}
        attachKeybind={command.keybindParts("file.attach")}
        attachShortcut={command.keybind("file.attach")}
        alternateKeybind={[formatKeybind("mod", language.t), "↵"]}
        exitShellKeybind={[formatKeybind("esc", language.t)]}
        suggestionBoundary={props.suggestionBoundary}
        tools={props.tools}
        attachControl={
          <ComposerEditorAddMenu
            disabled={props.model.state.mode === "shell"}
            title={language.t("ui.promptInput.add")}
            keybind={command.keybindParts("file.attach")}
            attachLabel={language.t("ui.promptInput.attachments")}
            attachShortcut={command.keybind("file.attach")}
            commandsLabel={language.t("ui.promptInput.commands")}
            contextLabel={language.t("ui.promptInput.context")}
            shellLabel={language.t("ui.promptInput.shell")}
            onAttach={() => props.model.attach()}
            onCommands={() => props.model.openCommands()}
            onContext={() => props.model.openContext()}
            onShell={() => props.model.openShell()}
            attachItem={
              <ComposerToolbarSlot
                at="session.composer.attach"
                active={() => !props.readOnly}
                composer={toolbar}
                standalone={() => (
                  <ComposerEditorAddMenuItem
                    shortcut={command.keybind("file.attach")}
                    onSelect={() => props.model.attach()}
                  >
                    {language.t("ui.promptInput.attachments")}
                  </ComposerEditorAddMenuItem>
                )}
              />
            }
          />
        }
        modelControl={
          <div class="flex min-w-0 items-center gap-1">
            <Show when={hosted()} fallback={hostModelControl}>
              <ComposerToolbarSlot at="session.composer.model" active={() => !props.readOnly} composer={toolbar} />
            </Show>
            <ComposerSourceStatusFallback
              sourceName={fallbackSourceLabel()}
              unavailableReason={
                externalExecutionSelected()
                  ? props.model.executionSource?.unavailableReason()
                  : props.model.model.selection.identity?.()?.unavailable
              }
              selectorWithdrawn={hosted() && !modelSlotActive()}
            />
          </div>
        }
      />
      <Show when={unavailableVariant()}>
        {(variant) => (
          <div role="alert" class="flex flex-wrap items-center gap-2 text-13-regular text-text-base">
            <span>{language.t("model.variant.unavailable", { variant: variant() })}</span>
            <Button
              size="small"
              variant="ghost"
              disabled={props.readOnly}
              onClick={() => props.model.model.selection.variant.set(undefined, { preference: false })}
            >
              {language.t("model.variant.useAutomatic")}
            </Button>
            <ManageModelButton model={props.model} target={props.target} />
          </div>
        )}
      </Show>
    </div>
  )
}

function ManageModelButton(props: { model: ComposerModel; target: ComposerTarget }) {
  const dialog = useDialog()
  const language = useLanguage()
  const data = useData()
  const location = useWorkspaceLocation()
  const tabs = useTabs()

  const manageModel = () => {
    const model = props.model.model.selection.current()

    if (!model) return
    const target = props.target

    const bindings =
      target.kind === "session"
        ? data.session.get(target.session.id)?.modelBindings
        : tabs.store.flatMap((tab) =>
            tab.type === "draft" && tab.draftID === target.draftID ? [tab.modelBindings] : [],
          )[0]

    const connection = bindings?.[model.provider.id]
    const directory = location().directory
    void dialog.show(() => (
      <ModelOverrideDialog
        mode="persisted"
        providerID={model.provider.id}
        modelID={model.id}
        modelName={model.name}
        connection={connection}
        runtimePackage={model.api.npm}
        directory={directory}
      />
    ))
  }

  return (
    <Button size="small" variant="ghost" onClick={manageModel}>
      {language.t("model.variant.manage")}
    </Button>
  )
}

function composerToolbar(
  model: ComposerModel,
  target: ComposerTarget,
  modelChooser: () => JSX.Element,
  attachShortcut: string,
): ComposerToolbarTarget {
  const selection = model.model.selection
  const selected = () => selection.identity?.() ?? selection.current()

  return {
    target,
    attachShortcut: attachShortcut,
    attach: () => {
      if (model.state.mode === "shell") return false
      model.attach()

      return true
    },
    modelControl: () => modelChooser(),
    model: {
      get name() {
        const current = selected()

        return current?.name ?? ""
      },
      get provider() {
        const current = selected()

        return current && "provider" in current ? current.provider : undefined
      },
      get unavailable() {
        return selection.identity?.()?.unavailable
      },
      get loading() {
        return model.model.loading
      },
      get selectable() {
        return !model.model.loading
      },
    },
  }
}

function ComposerModelControl(props: {
  loading: boolean
  paid: boolean
  title: string
  keybind: string[]
  model: ComposerModel["model"]["selection"]
  executionSource?: ExecutionSourceControl
  canSwitchExecutionSource?: boolean
  onOpenExecutionSourceSettings?: () => void
  provider?: { id: string; canonical?: string; name: string }
  modelName: string
  unavailable?: string
  onClose: () => void
  onUnpaidClick: () => void
}) {
  const language = useLanguage()
  const shouldAnimate = createMemo<boolean>((previous) => previous ?? props.loading)
  const mobile = createMediaQuery("(max-width: 767px)")

  const activeExternal = () => {
    const sel = props.executionSource?.selection()

    return sel && sel.source !== "builtin" ? sel : undefined
  }

  const hasVisibleExternalCandidates = createMemo(() => {
    if (!props.executionSource || props.canSwitchExecutionSource === false) return false

    if (props.executionSource.showInComposer?.() === false) return false

    return props.executionSource.catalog().some(isExecutionSourceCandidateReady)
  })

  const externalStatusSuffix = () => {
    if (!activeExternal() || !props.executionSource) return undefined

    if (props.executionSource.connected?.() === false) return language.t("composer.executionSource.status.disconnected")
    const blocked = props.executionSource.sendBlockReason?.()

    if (blocked === "checking") return language.t("composer.executionSource.status.verifying")

    if (blocked === "error") return language.t("composer.executionSource.status.verifyFailed")

    if (props.executionSource.catalogLoaded?.() === false && !props.executionSource.entry())
      return language.t("composer.executionSource.status.loading")

    if (props.executionSource.unavailableReason()) return language.t("composer.executionSource.status.unavailable")

    return undefined
  }

  const displayName = () => {
    const ext = activeExternal()

    if (ext) return formatExecutionSourceTriggerLabel(ext, props.executionSource?.entry())

    return props.modelName
  }

  const tooltipDetail = () => {
    if (activeExternal()) {
      const blocked = props.executionSource?.sendBlockReason?.()

      if (blocked === "checking") return language.t("composer.executionSource.protectionChecking")

      if (blocked === "error") return language.t("composer.executionSource.protectionError")
      const selection = activeExternal()
      const entry = props.executionSource?.entry()
      const model = findSelectedModelDescriptor(selection, entry)

      const identity =
        selection?.model && selection.model !== "default"
          ? [selection.modelProvider ?? model?.modelProvider, selection.model].filter(Boolean).join(" · ")
          : language.t("composer.executionSource.followDefaultNamed", {
              source: entry?.name ?? selection?.source ?? "",
            })

      return (
        props.executionSource?.unavailableReason() ??
        [
          identity,
          executionSourceSnapshot(entry, selection?.connection)?.status === "stale"
            ? language.t("settings.executionSources.stale")
            : undefined,
        ]
          .filter(Boolean)
          .join(" · ")
      )
    }

    return props.unavailable
  }

  const content = () => (
    <>
      <Show
        when={activeExternal()}
        fallback={
          <Show when={props.provider}>
            {(provider) => (
              <ProviderModelIcon
                provider={provider()}
                class="shrink-0 opacity-40 transition-opacity duration-150 group-hover:opacity-100"
              />
            )}
          </Show>
        }
      >
        {(ext) => <ExecutionSourceIcon sourceID={ext().source} size={15} />}
      </Show>
      <span class="truncate leading-4">{displayName()}</span>
      <Show
        when={activeExternal()}
        fallback={
          <Show when={props.unavailable}>
            <span class="shrink-0 text-text-weak">{language.t("model.selection.unavailable.label")}</span>
          </Show>
        }
      >
        <Show when={externalStatusSuffix()}>
          {(suffix) => <span class="shrink-0 text-text-weak">({suffix()})</span>}
        </Show>
      </Show>
      <span class="-ml-0.5 -mr-1 flex shrink-0">
        <Icon name="chevron-down" />
      </span>
    </>
  )

  return (
    <Show when={!props.loading}>
      <Tooltip
        inactive={mobile()}
        placement="top"
        gutter={4}
        value={
          <>
            {props.title}
            <Show when={tooltipDetail()}>
              <span>{tooltipDetail()}</span>
            </Show>
            <Keybind keys={props.keybind} variant="neutral" />
          </>
        }
      >
        <Show
          when={
            props.paid ||
            mobile() ||
            props.model.groups().length > 0 ||
            Boolean(activeExternal()) ||
            hasVisibleExternalCandidates()
          }
          fallback={
            <Button
              data-action="composer-model"
              data-control-type="dialog"
              variant="ghost-muted"
              size="normal"
              class="min-w-0 max-w-[240px] justify-start ![font-weight:440] group"
              classList={{ "animate-in fade-in": shouldAnimate() }}
              style={{ height: "28px" }}
              onClick={props.onUnpaidClick}
            >
              {content()}
            </Button>
          }
        >
          <ModelSelectorPopover
            model={props.model}
            unpaid={!props.paid}
            executionSource={props.executionSource}
            canSwitchExecutionSource={props.canSwitchExecutionSource}
            onOpenExecutionSourceSettings={props.onOpenExecutionSourceSettings}
            trigger={(triggerProps) => (
              <Button
                {...triggerProps}
                variant="ghost-muted"
                size="normal"
                style={{ height: "28px" }}
                class="min-w-0 max-w-[240px] justify-start ![font-weight:440] group"
                classList={{ "animate-in fade-in": shouldAnimate() }}
                data-action="composer-model"
                data-control-type={mobile() ? "drawer" : "popover"}
              >
                {content()}
              </Button>
            )}
            onClose={props.onClose}
          />
        </Show>
      </Tooltip>
    </Show>
  )
}
