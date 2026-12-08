import { Show, createMemo, type JSX } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { Button } from "@omnixa/ui/button"
import { useDialog } from "@omnixa/ui/context/dialog"
import { Icon } from "@omnixa/ui/icon"
import { Keybind } from "@omnixa/ui/keybind"
import { ProviderModelIcon } from "@/providers/models/provider-group"
import { Tooltip } from "@omnixa/ui/tooltip"
import type { ComposerTarget, ComposerToolbarTarget } from "@omnixa/gui-extensions/sdk"
import { ComposerEditor, ComposerEditorAddMenu, ComposerEditorAddMenuItem } from "./editor/editor"
import { ModelSelectorPopover } from "@/providers/models/select-dialog"
import { DialogSelectModelUnpaid } from "@/providers/models/unpaid"
import { formatKeybind, useCommand } from "@/shell/commands/command"
import { useLanguage } from "@/runtime/i18n/language"
import type { ComposerModel } from "./model"
import { ComposerExecutionSourceControl, ComposerSourceStatusFallback } from "./execution-source-control"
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
  const hosted = useComposerHost()
  const modelSlotActive = useComposerSlotActive("session.composer.model")
  const selectedModel = () => props.model.model.selection.identity?.() ?? props.model.model.selection.current()
  const activeExecutionSource = () => props.model.executionSource?.selection()
  const externalExecutionSelected = () =>
    Boolean(activeExecutionSource() && activeExecutionSource()?.source !== "builtin")
  const fallbackSourceLabel = () => {
    const entry = props.model.executionSource?.entry()
    const selection = activeExecutionSource()
    if (entry) return selection?.model ? `${entry.name} · ${selection.model}` : entry.name
    if (selection && selection.source !== "builtin")
      return selection.model ? `${selection.source} · ${selection.model}` : selection.source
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
            <Show when={props.model.executionSource}>
              {(control) => <ComposerExecutionSourceControl control={control()} onClose={props.model.restoreFocus} />}
            </Show>
            <Show when={!externalExecutionSelected()}>
              <Show when={hosted()} fallback={hostModelControl}>
                <ComposerToolbarSlot at="session.composer.model" active={() => !props.readOnly} composer={toolbar} />
              </Show>
            </Show>
            <ComposerSourceStatusFallback
              sourceName={fallbackSourceLabel()}
              unavailableReason={props.model.executionSource?.unavailableReason()}
              selectorWithdrawn={hosted() && !modelSlotActive() && !externalExecutionSelected()}
            />
          </div>
        }
      />
    </div>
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
  provider?: { id: string; canonical?: string; name: string }
  modelName: string
  unavailable?: string
  onClose: () => void
  onUnpaidClick: () => void
}) {
  const language = useLanguage()
  const shouldAnimate = createMemo<boolean>((previous) => previous ?? props.loading)
  const mobile = createMediaQuery("(max-width: 767px)")

  const content = () => (
    <>
      <Show when={props.provider}>
        {(provider) => (
          <ProviderModelIcon
            provider={provider()}
            class="shrink-0 opacity-40 transition-opacity duration-150 group-hover:opacity-100"
          />
        )}
      </Show>
      <span class="truncate leading-4">{props.modelName}</span>
      <Show when={props.unavailable}>
        <span class="shrink-0 text-text-weak">{language.t("model.selection.unavailable.label")}</span>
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
            <Show when={props.unavailable}>
              <span>{props.unavailable}</span>
            </Show>
            <Keybind keys={props.keybind} variant="neutral" />
          </>
        }
      >
        <Show
          when={props.paid || mobile() || props.model.groups().length > 0}
          fallback={
            <Button
              data-action="composer-model"
              data-control-type="dialog"
              variant="ghost-muted"
              size="normal"
              class="min-w-0 max-w-[220px] justify-start ![font-weight:440] group"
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
            trigger={(triggerProps) => (
              <Button
                {...triggerProps}
                variant="ghost-muted"
                size="normal"
                style={{ height: "28px" }}
                class="min-w-0 max-w-[220px] justify-start ![font-weight:440] group"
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
