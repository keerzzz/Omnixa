import type { ModelSourceMetadata, ModelSourceOrigins } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Collapsible } from "@omnixa/ui/collapsible"
import { useDialogLayer } from "@omnixa/ui/context/dialog"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { Select } from "@omnixa/ui/select"
import { TextField } from "@omnixa/ui/text-field"
import { createUniqueId, For, onCleanup, Show } from "solid-js"
import { createStore, produce, reconcile } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import {
  type ProviderProtocol,
  buildProtocolVariants,
  defaultThinkingLevelsByProtocol,
  orderedThinkingLevels,
  thinkingLevelsByProtocol,
  validThinkingLevelID,
  validateThinkingLevels,
} from "./form"
import {
  commonModalities,
  compatibilityBoolKeys,
  createPriceTierRow,
  type DefinitionModel,
  maxTokensFieldOptions,
  type ModelOverrideDraft,
  type ModelOverrideFieldErrors,
  modelOverridesFromDefinition,
  parseModalities,
  type PriceTierError,
  reasoningFieldPresets,
  toggleModality,
  type TriState,
} from "./model-override"

const triStateOptions: readonly TriState[] = ["auto", "true", "false"]

const reasoningModeOptions = ["auto", ...reasoningFieldPresets, "custom"] as const

const limits = [
  { field: "context", key: "context" },
  { field: "inputLimit", key: "input" },
  { field: "outputLimit", key: "output" },
] as const

// The dialog captures Escape on window before it can reach the focused inline editor.
export function useModelFieldDismiss(beforeDismiss?: () => boolean) {
  const layer = useDialogLayer()
  const fields = new WeakMap<Element, () => void>()

  layer?.setBeforeDismiss(() => {
    const cancel = document.activeElement && fields.get(document.activeElement)

    if (!cancel) return beforeDismiss?.() ?? true
    cancel()

    return false
  })

  onCleanup(() => layer?.setBeforeDismiss(undefined))

  return fields
}

export function ModelOverrideFields(props: {
  dismiss: ReturnType<typeof useModelFieldDismiss>
  draft: ModelOverrideDraft
  disabled: boolean
  protocol?: ProviderProtocol
  original?: DefinitionModel
  metadata?: ModelSourceMetadata
  origins?: ModelSourceOrigins
  fieldErrors: ModelOverrideFieldErrors
  priceErrors: PriceTierError[]
}) {
  const language = useLanguage()
  const [draft, setDraft] = createStore(props.draft)
  const disabled = () => props.disabled
  const protocol = () => props.protocol
  const origins = () => props.origins
  const originText = (value: string | undefined) => (value ? language.t("provider.model.origin." + value) : undefined)
  const toolsID = createUniqueId()
  const modeID = createUniqueId()
  const tools = () => (origins()?.capabilities?.tools === "user" ? undefined : props.metadata?.capabilities?.tools)

  const thinkingModes = () =>
    (["auto", "preserve", "custom", "hidden"] as const).filter((mode) => {
      if (mode === "preserve") return !!props.original?.variants || draft.thinkingMode === mode

      return mode !== "custom" || !!protocol()
    })

  const effortLabel = (level: string) => {
    if (level === "low" || level === "medium" || level === "high" || level === "xhigh" || level === "max")
      return language.t("composer.executionSource.effort." + level)

    return level
  }

  const thinkingLevels = () => {
    const current = protocol()
    const supported = current ? thinkingLevelsByProtocol[current] : []

    return orderedThinkingLevels([...new Set([...supported, ...draft.thinkingLevels])])
  }

  const thinkingError = () =>
    draft.thinkingMode === "custom"
      ? validateThinkingLevels(
          protocol(),
          draft.thinkingLevels,
          draft.thinkingValues,
          language.t,
          draft.customLevelProtocols,
        )
      : undefined

  const replacedVariants = () => {
    const original = props.original

    return original &&
      modelOverridesFromDefinition(original, protocol()).thinkingMode === "preserve" &&
      draft.thinkingMode !== "preserve"
      ? original
      : undefined
  }

  const setThinkingMode = (mode: "auto" | "preserve" | "custom" | "hidden") => {
    if (draft.thinkingMode === mode) return
    setDraft("thinkingMode", mode)

    if (mode === "custom") {
      const current = protocol()

      if (current && draft.thinkingLevels.length === 0)
        setDraft("thinkingLevels", [...defaultThinkingLevelsByProtocol[current]])
    }
  }

  const hasCompatibilityOverride = () =>
    draft.compatibility.reasoningFieldMode !== "auto" ||
    draft.compatibility.maxTokensField !== "auto" ||
    compatibilityBoolKeys.some((key) => draft.compatibility[key] !== "auto")

  const hasPricingOverride = () =>
    draft.pricing.tiers.length > 0 || draft.quoteValidFrom.trim().length > 0 || draft.quoteValidUntil.trim().length > 0

  return (
    <div class="flex min-w-0 flex-col gap-3">
      <div class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
        <For each={limits}>
          {({ field, key }) => {
            const source = () => origins()?.limit?.[key]
            const value = () => (source() === "user" ? undefined : props.metadata?.limit?.[key])

            return (
              <TextField
                label={language.t("provider.model.override." + field)}
                value={draft[field]}
                inputmode="numeric"
                dir="ltr"
                placeholder={value()?.toLocaleString(language.intl()) ?? language.t("provider.model.unknown")}
                description={
                  draft[field].trim()
                    ? originText("user")
                    : source() === "runtime-default"
                      ? originText(source())
                      : undefined
                }
                onChange={(value) => setDraft(field, value)}
                validationState={props.fieldErrors[field] ? "invalid" : undefined}
                error={props.fieldErrors[field]}
                disabled={disabled()}
              />
            )
          }}
        </For>
      </div>
      <For each={["input", "output"] as const}>
        {(field) => {
          const label = () => language.t("provider.model.override." + field)

          const inherited = () =>
            origins()?.capabilities?.[field] === "user" ? undefined : props.metadata?.capabilities?.[field]

          const auto = () => !draft[field].trim()
          const types = () => (auto() ? (inherited()?.join(", ") ?? "") : draft[field])
          const active = () => parseModalities(types())

          return (
            <div
              role="group"
              aria-label={label()}
              class="grid min-w-0 items-start gap-2 sm:grid-cols-[7rem_minmax(0,1fr)]"
            >
              <span class="text-13-medium text-text-base sm:pt-1.5">{label()}</span>
              <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={disabled()}
                  aria-pressed={auto()}
                  onClick={() => setDraft(field, "")}
                  class="inline-flex min-h-7 items-center rounded-md border px-2 text-12-regular text-text-base hover:bg-v2-overlay-simple-overlay-hover focus-visible:outline-v2-border-border-focus disabled:opacity-50"
                  classList={{
                    "border-v2-border-border-focus bg-v2-background-bg-layer-02 text-text-strong": auto(),
                    "border-v2-border-border-base": !auto(),
                  }}
                >
                  {language.t("provider.model.override.auto")}
                </button>
                <For each={[...new Set([...commonModalities, ...active()])]}>
                  {(type) => {
                    const selected = () => active().includes(type)
                    const known = commonModalities.find((key) => type === key)

                    return (
                      <button
                        type="button"
                        aria-pressed={selected()}
                        disabled={disabled()}
                        onClick={() => setDraft(field, toggleModality(types(), type))}
                        class="inline-flex min-h-7 min-w-0 items-center gap-1 rounded-md border px-2 py-1 text-12-regular transition-colors focus-visible:outline-v2-border-border-focus disabled:opacity-50"
                        classList={{
                          "border-v2-border-border-focus bg-v2-background-bg-layer-02 text-text-strong": selected(),
                          "border-v2-border-border-base text-text-base hover:bg-v2-overlay-simple-overlay-hover":
                            !selected(),
                        }}
                      >
                        <Icon name={selected() ? "check" : "plus-small"} size="small" class="shrink-0" />
                        <bdi class="[overflow-wrap:anywhere]">{known ? language.t("model.input." + known) : type}</bdi>
                      </button>
                    )
                  }}
                </For>
                <details class="min-w-0 text-12-regular text-text-base">
                  <summary class="cursor-pointer rounded-md px-2 py-1">
                    {language.t("provider.model.override.editTypes")}
                  </summary>
                  <TextField
                    label={label()}
                    value={draft[field]}
                    placeholder={language.t("provider.model.override.auto")}
                    description={language.t("provider.model.override.modalities")}
                    onChange={(value) => setDraft(field, value)}
                    disabled={disabled()}
                  />
                </details>
                <Show when={auto() && !active().length}>
                  <span class="text-12-regular text-text-weak">
                    {language.t(inherited() ? "provider.model.modalities.none" : "provider.model.unknown")}
                  </span>
                </Show>
              </div>
            </div>
          )
        }}
      </For>
      <div
        class="grid items-start gap-2 sm:grid-cols-[7rem_minmax(0,1fr)]"
        role="radiogroup"
        aria-label={language.t("provider.model.override.tools")}
      >
        <span class="text-13-medium text-text-base sm:pt-1.5">{language.t("provider.model.override.tools")}</span>
        <div class="flex flex-wrap gap-1.5">
          <For each={["auto", "supported", "unsupported"] as const}>
            {(value) => (
              <Choice
                name={toolsID}
                label={language.t("provider.model.override." + value)}
                selected={draft.tools === value}
                disabled={disabled()}
                onSelect={() => setDraft("tools", value)}
                detail={
                  value === "auto"
                    ? language.t(
                        tools() === undefined
                          ? "provider.model.unknown"
                          : tools()
                            ? "provider.model.override.supported"
                            : "provider.model.override.unsupported",
                      )
                    : undefined
                }
              />
            )}
          </For>
        </div>
      </div>
      <section class="flex min-w-0 flex-col gap-2" aria-label={language.t("provider.thinking.label")}>
        <div class="grid items-start gap-2 sm:grid-cols-[7rem_minmax(0,1fr)]">
          <span class="text-13-medium text-text-base sm:pt-1.5">{language.t("provider.thinking.label")}</span>
          <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label={language.t("provider.thinking.mode")}>
            <For each={thinkingModes()}>
              {(mode) => (
                <Choice
                  name={modeID}
                  label={language.t("provider.thinking.mode." + mode)}
                  selected={draft.thinkingMode === mode}
                  disabled={disabled()}
                  onSelect={() => setThinkingMode(mode)}
                />
              )}
            </For>
          </div>
        </div>
        <div class="flex min-w-0 flex-col gap-2 sm:ps-[7.5rem]">
          <Show when={draft.thinkingMode === "preserve"}>
            <div class="flex flex-col gap-2 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 p-3 text-12-regular text-text-base">
              <span class="text-12-medium text-text-strong">
                {language.plural("provider.custom.thinking.summary.preserve", draft.preservedVariantCount)}
              </span>
              <p>{language.t("provider.thinking.preserve.description")}</p>
              <div class="flex flex-wrap gap-2">
                <Show when={protocol()}>
                  {(current) => (
                    <Button
                      type="button"
                      size="small"
                      variant="neutral"
                      disabled={disabled()}
                      onClick={() => {
                        setDraft("thinkingMode", "custom")
                        setDraft("thinkingLevels", [...defaultThinkingLevelsByProtocol[current()]])
                      }}
                    >
                      {language.t("provider.thinking.preserve.override")}
                    </Button>
                  )}
                </Show>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  disabled={disabled()}
                  onClick={() => setDraft("thinkingMode", "auto")}
                >
                  {language.t("provider.thinking.preserve.auto")}
                </Button>
              </div>
            </div>
          </Show>
          <Show when={draft.thinkingMode === "auto"}>
            <p class="text-12-regular text-text-weak">{language.t("provider.thinking.auto.description")}</p>
          </Show>
          <Show when={draft.thinkingMode === "hidden"}>
            <p class="text-12-regular text-text-weak">{language.t("provider.thinking.hidden.description")}</p>
          </Show>
          <Show when={draft.thinkingMode === "custom" && protocol()}>
            {(current) => (
              <div class="flex flex-col gap-2">
                <div class="flex flex-wrap gap-1.5" role="group" aria-label={language.t("provider.thinking.levels")}>
                  <For each={thinkingLevels()}>
                    {(level) => {
                      const selected = () => draft.thinkingLevels.includes(level)
                      const preset = () => thinkingLevelsByProtocol[current()].includes(level)
                      const custom = () => !preset() && draft.customLevelProtocols[level] === current()

                      return (
                        <button
                          type="button"
                          disabled={disabled()}
                          aria-label={custom() ? language.t("provider.thinking.levels.remove", { level }) : undefined}
                          aria-pressed={selected()}
                          onClick={() => {
                            if (!selected()) return setDraft("thinkingLevels", (levels) => [...levels, level])
                            setDraft(
                              produce((model) => {
                                model.thinkingLevels = model.thinkingLevels.filter((item) => item !== level)

                                if (!preset()) {
                                  delete model.customLevelProtocols[level]
                                  delete model.thinkingValues[level]
                                }
                              }),
                            )
                          }}
                          class="inline-flex min-h-7 min-w-0 items-center gap-1 rounded-md border px-2 py-1 font-mono text-12-regular transition-colors focus-visible:outline-v2-border-border-focus disabled:cursor-not-allowed disabled:opacity-50"
                          classList={{
                            "border-v2-border-border-focus bg-v2-background-bg-layer-02 text-text-strong": selected(),
                            "border-v2-border-border-base bg-transparent text-text-base hover:bg-v2-overlay-simple-overlay-hover":
                              !selected(),
                          }}
                        >
                          <Icon name={selected() ? "check" : "plus-small"} size="small" class="shrink-0" />
                          <bdi class="[overflow-wrap:anywhere]">
                            {preset()
                              ? effortLabel(level)
                              : custom()
                                ? level
                                : language.t("provider.thinking.levels.unsupported", { level })}
                          </bdi>
                          <Show when={custom()}>
                            <Icon name="close" size="small" class="shrink-0" />
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                  <AddThinkingLevel
                    dismiss={props.dismiss}
                    disabled={disabled()}
                    selected={draft.thinkingLevels}
                    onAdd={(id) => {
                      if (!thinkingLevelsByProtocol[current()].includes(id))
                        setDraft("customLevelProtocols", id, current())
                      setDraft("thinkingLevels", (levels) => [...levels, id])
                    }}
                  />
                </div>
                <div class="grid min-w-0 grid-cols-2 gap-2 [overflow-wrap:anywhere] sm:grid-cols-3">
                  <For each={thinkingLevels().filter((level) => draft.thinkingLevels.includes(level))}>
                    {(level) => (
                      <Show
                        when={current() === "chat"}
                        fallback={
                          <Show
                            when={draft.thinkingValues[level] !== undefined && draft.thinkingValues[level] !== level}
                          >
                            <code dir="ltr" class="text-12-regular text-text-base">
                              {level} → {draft.thinkingValues[level]}
                            </code>
                          </Show>
                        }
                      >
                        <TextField
                          label={language.t("provider.thinking.values.label", { level })}
                          dir="ltr"
                          value={draft.thinkingValues[level] ?? level}
                          onChange={(value) => setDraft("thinkingValues", level, value)}
                          disabled={disabled()}
                        />
                      </Show>
                    )}
                  </For>
                </div>
                <Show
                  when={
                    current() !== "chat" &&
                    draft.thinkingLevels.some(
                      (level) => draft.thinkingValues[level] !== undefined && draft.thinkingValues[level] !== level,
                    )
                  }
                >
                  <Button
                    type="button"
                    size="small"
                    variant="neutral"
                    disabled={disabled()}
                    onClick={() => setDraft("thinkingValues", reconcile({}))}
                  >
                    {language.t("provider.thinking.values.restore")}
                  </Button>
                </Show>
                <Show when={current() === "google"}>
                  <p class="text-12-regular text-text-weak">{language.t("provider.thinking.google.note")}</p>
                </Show>
              </div>
            )}
          </Show>
          <Show when={!protocol() && draft.thinkingMode === "custom"}>
            <p class="text-12-regular text-text-weak">{language.t("provider.thinking.protocol.unsupported")}</p>
          </Show>
          <Show when={thinkingError()}>
            {(error) => (
              <p role="alert" class="text-12-regular text-text-base">
                {error()}
              </p>
            )}
          </Show>
          <Show when={replacedVariants()}>
            {(original) => (
              <div class="flex flex-col gap-2 rounded-md border border-border-weak-base p-3">
                <h4 class="text-12-medium text-text-strong">{language.t("provider.thinking.replacement.before")}</h4>
                <pre dir="ltr" class="overflow-x-auto whitespace-pre-wrap text-12-regular text-text-base">
                  {JSON.stringify({ variants: original().variants, variantsMode: original().variantsMode }, null, 2)}
                </pre>
                <h4 class="text-12-medium text-text-strong">{language.t("provider.thinking.replacement.after")}</h4>
                <Show
                  when={draft.thinkingMode !== "auto"}
                  fallback={
                    <p class="text-12-regular text-text-base">{language.t("provider.thinking.auto.description")}</p>
                  }
                >
                  <pre dir="ltr" class="overflow-x-auto whitespace-pre-wrap text-12-regular text-text-base">
                    {JSON.stringify(
                      {
                        variantsMode: "replace",
                        variants:
                          draft.thinkingMode === "hidden"
                            ? []
                            : buildProtocolVariants(protocol(), draft.thinkingLevels, draft.thinkingValues),
                      },
                      null,
                      2,
                    )}
                  </pre>
                </Show>
              </div>
            )}
          </Show>
        </div>
      </section>
      <Collapsible
        variant="ghost"
        defaultOpen={hasPricingOverride() || hasCompatibilityOverride() || Boolean(draft.family)}
      >
        <Collapsible.Trigger>
          <span>{language.t("provider.model.override.advanced")}</span>
          <Collapsible.Arrow />
        </Collapsible.Trigger>
        <Collapsible.Content class="data-[closed]:hidden">
          <div class="flex min-w-0 flex-col gap-3 pt-2">
            <TextField
              label={language.t("provider.model.override.family")}
              value={draft.family}
              placeholder={
                (origins()?.family !== "user" && props.metadata?.family) || language.t("provider.model.override.auto")
              }
              onChange={(value) => setDraft("family", value)}
              disabled={disabled()}
            />
            <Collapsible variant="ghost" defaultOpen={hasCompatibilityOverride()}>
              <Collapsible.Trigger>
                <span>{language.t("provider.model.override.section.compatibility")}</span>
                <Collapsible.Arrow />
              </Collapsible.Trigger>
              <Collapsible.Content class="data-[closed]:hidden">
                <div class="flex flex-col gap-4 border-t border-border-weak-base pt-3">
                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div class="flex flex-col gap-2">
                      <span class="text-13-medium text-text-base">
                        {language.t("provider.model.override.compatibility.reasoningField")}
                      </span>
                      <Select
                        options={[...reasoningModeOptions]}
                        current={draft.compatibility.reasoningFieldMode}
                        label={(value) => {
                          if (value === "auto") return language.t("provider.model.override.auto")

                          if (value === "custom")
                            return language.t("provider.model.override.compatibility.reasoningField.custom")

                          return value
                        }}
                        onSelect={(value) => {
                          if (value) setDraft("compatibility", "reasoningFieldMode", value)
                        }}
                        disabled={disabled()}
                        aria-label={language.t("provider.model.override.compatibility.reasoningField")}
                      />
                    </div>
                    <div class="flex flex-col gap-2">
                      <span class="text-13-medium text-text-base">
                        {language.t("provider.model.override.compatibility.maxTokensField")}
                      </span>
                      <Select
                        options={[...maxTokensFieldOptions]}
                        current={draft.compatibility.maxTokensField}
                        label={(value) => (value === "auto" ? language.t("provider.model.override.auto") : value)}
                        onSelect={(value) => {
                          if (value) setDraft("compatibility", "maxTokensField", value)
                        }}
                        disabled={disabled()}
                        aria-label={language.t("provider.model.override.compatibility.maxTokensField")}
                      />
                    </div>
                  </div>
                  <Show when={draft.compatibility.reasoningFieldMode === "custom"}>
                    <TextField
                      label={language.t("provider.model.override.compatibility.reasoningField.custom")}
                      placeholder={language.t("provider.model.override.compatibility.reasoningField.placeholder")}
                      value={draft.compatibility.reasoningFieldCustom}
                      onChange={(value) => setDraft("compatibility", "reasoningFieldCustom", value)}
                      disabled={disabled()}
                    />
                  </Show>
                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <For each={compatibilityBoolKeys}>
                      {(key) => (
                        <div class="flex flex-col gap-1.5">
                          <span class="text-13-medium text-text-base">
                            {language.t(`provider.model.override.compatibility.${key}`)}
                          </span>
                          <Select
                            options={[...triStateOptions]}
                            current={draft.compatibility[key]}
                            label={(value) =>
                              value === "auto"
                                ? language.t("provider.model.override.auto")
                                : language.t(`provider.model.override.triState.${value}`)
                            }
                            onSelect={(value) => {
                              if (value) setDraft("compatibility", key, value)
                            }}
                            disabled={disabled()}
                            aria-label={language.t(`provider.model.override.compatibility.${key}`)}
                          />
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Collapsible.Content>
            </Collapsible>

            <Collapsible variant="ghost" defaultOpen={hasPricingOverride()}>
              <Collapsible.Trigger>
                <span>{language.t("provider.model.override.section.pricing")}</span>
                <Collapsible.Arrow />
              </Collapsible.Trigger>
              <Collapsible.Content class="data-[closed]:hidden">
                <div class="flex flex-col gap-4 border-t border-border-weak-base pt-3">
                  <Show when={origins()?.quote}>
                    {(value) => <p class="text-12-regular text-text-weak">{originText(value())}</p>}
                  </Show>
                  <Show
                    when={draft.pricing.tiers.length > 0}
                    fallback={
                      <p class="text-12-regular text-text-weak">
                        {language.t("provider.model.override.pricing.empty")}
                      </p>
                    }
                  >
                    <For each={draft.pricing.tiers}>
                      {(tier, index) => (
                        <div
                          class="flex flex-col gap-3 rounded-md border border-v2-border-border-base p-3"
                          data-row={tier.id}
                        >
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-13-medium text-text-strong">
                              {language.t("provider.model.override.pricing.tierIndex", { index: index() + 1 })}
                            </span>
                            <IconButton
                              type="button"
                              icon={<Icon name="trash" />}
                              variant="ghost"
                              disabled={disabled()}
                              aria-label={language.t("provider.model.override.pricing.removeTier")}
                              onClick={() => {
                                setDraft(
                                  "pricing",
                                  produce((pricing) => {
                                    pricing.tiers.splice(index(), 1)
                                    pricing.explicitEmpty = false
                                  }),
                                )
                                setDraft("quoteReset", false)
                              }}
                            />
                          </div>
                          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <TextField
                              label={language.t("provider.model.override.pricing.input")}
                              inputmode="decimal"
                              value={tier.input}
                              onChange={(value) => {
                                setDraft("pricing", "tiers", index(), "input", value)
                                setDraft("quoteReset", false)
                              }}
                              validationState={props.priceErrors[index()]?.input ? "invalid" : undefined}
                              error={props.priceErrors[index()]?.input}
                              disabled={disabled()}
                            />
                            <TextField
                              label={language.t("provider.model.override.pricing.output")}
                              inputmode="decimal"
                              value={tier.output}
                              onChange={(value) => {
                                setDraft("pricing", "tiers", index(), "output", value)
                                setDraft("quoteReset", false)
                              }}
                              validationState={props.priceErrors[index()]?.output ? "invalid" : undefined}
                              error={props.priceErrors[index()]?.output}
                              disabled={disabled()}
                            />
                            <TextField
                              label={language.t("provider.model.override.pricing.cacheRead")}
                              inputmode="decimal"
                              value={tier.cacheRead}
                              onChange={(value) => {
                                setDraft("pricing", "tiers", index(), "cacheRead", value)
                                setDraft("quoteReset", false)
                              }}
                              validationState={props.priceErrors[index()]?.cacheRead ? "invalid" : undefined}
                              error={props.priceErrors[index()]?.cacheRead}
                              disabled={disabled()}
                            />
                            <TextField
                              label={language.t("provider.model.override.pricing.cacheWrite")}
                              inputmode="decimal"
                              value={tier.cacheWrite}
                              onChange={(value) => {
                                setDraft("pricing", "tiers", index(), "cacheWrite", value)
                                setDraft("quoteReset", false)
                              }}
                              validationState={props.priceErrors[index()]?.cacheWrite ? "invalid" : undefined}
                              error={props.priceErrors[index()]?.cacheWrite}
                              disabled={disabled()}
                            />
                          </div>
                          <TextField
                            label={language.t("provider.model.override.pricing.contextThreshold")}
                            placeholder={language.t("provider.model.override.pricing.contextThreshold.placeholder")}
                            inputmode="numeric"
                            value={tier.tierSize}
                            onChange={(value) => {
                              setDraft("pricing", "tiers", index(), "tierSize", value)
                              setDraft("quoteReset", false)
                            }}
                            validationState={props.priceErrors[index()]?.tierSize ? "invalid" : undefined}
                            error={props.priceErrors[index()]?.tierSize}
                            disabled={disabled()}
                          />
                        </div>
                      )}
                    </For>
                  </Show>
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    icon="plus-small"
                    class="self-start"
                    disabled={disabled()}
                    onClick={() => {
                      setDraft(
                        "pricing",
                        produce((pricing) => {
                          pricing.tiers.push(createPriceTierRow())
                          pricing.explicitEmpty = false
                        }),
                      )
                      setDraft("quoteReset", false)
                    }}
                  >
                    {language.t("provider.model.override.pricing.addTier")}
                  </Button>
                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <TextField
                      label={language.t("provider.model.override.quoteValidFrom")}
                      value={draft.quoteValidFrom}
                      description={language.t("provider.model.override.quoteDate")}
                      onChange={(value) => {
                        setDraft("quoteValidFrom", value)
                        setDraft("quoteReset", false)
                      }}
                      validationState={props.fieldErrors.quoteValidFrom ? "invalid" : undefined}
                      error={props.fieldErrors.quoteValidFrom}
                      disabled={disabled()}
                    />
                    <TextField
                      label={language.t("provider.model.override.quoteValidUntil")}
                      value={draft.quoteValidUntil}
                      description={language.t("provider.model.override.quoteDate")}
                      onChange={(value) => {
                        setDraft("quoteValidUntil", value)
                        setDraft("quoteReset", false)
                      }}
                      validationState={props.fieldErrors.quoteValidUntil ? "invalid" : undefined}
                      error={props.fieldErrors.quoteValidUntil}
                      disabled={disabled()}
                    />
                  </div>
                </div>
              </Collapsible.Content>
            </Collapsible>
          </div>
        </Collapsible.Content>
      </Collapsible>
    </div>
  )
}

function AddThinkingLevel(props: {
  dismiss: ReturnType<typeof useModelFieldDismiss>
  disabled: boolean
  selected: readonly string[]
  onAdd: (id: string) => void
}) {
  const language = useLanguage()
  const [entry, setEntry] = createStore({ open: false, value: "", error: "" })
  const close = () => setEntry({ open: false, value: "", error: "" })

  const add = () => {
    const id = entry.value.trim()

    if (!validThinkingLevelID(id)) return setEntry("error", language.t("provider.thinking.levels.invalid"))

    if (props.selected.includes(id)) return setEntry("error", language.t("provider.thinking.levels.unique"))
    props.onAdd(id)
    close()
  }

  return (
    <Show
      when={entry.open}
      fallback={
        <Button
          type="button"
          size="small"
          variant="ghost"
          icon="plus-small"
          disabled={props.disabled}
          onClick={() => setEntry("open", true)}
        >
          {language.t("provider.thinking.levels.add")}
        </Button>
      }
    >
      <div class="flex w-full min-w-0 flex-col gap-1.5">
        <div class="flex min-w-0 flex-wrap items-start gap-1.5">
          <div class="min-w-0 flex-1 basis-36">
            <TextField
              label={language.t("provider.thinking.levels.id")}
              hideLabel
              placeholder={language.t("provider.thinking.levels.id")}
              autocomplete="off"
              dir="ltr"
              ref={(input: HTMLInputElement) => {
                props.dismiss.set(input, close)
                queueMicrotask(() => input.focus())
              }}
              value={entry.value}
              disabled={props.disabled}
              validationState={entry.error ? "invalid" : undefined}
              error={entry.error}
              onChange={(value) => setEntry({ value, error: "" })}
              onKeyDown={(event: KeyboardEvent) => {
                if (event.isComposing || event.key !== "Enter") return
                event.preventDefault()
                event.stopPropagation()
                add()
              }}
            />
          </div>
          <div class="flex items-center gap-1">
            <Button
              type="button"
              size="small"
              variant="neutral"
              onClick={add}
              disabled={props.disabled || !entry.value.trim()}
            >
              {language.t("provider.thinking.levels.confirm")}
            </Button>
            <Button type="button" size="small" variant="ghost" onClick={close} disabled={props.disabled}>
              {language.t("common.cancel")}
            </Button>
          </div>
        </div>
        <span class="text-12-regular text-text-weak">{language.t("provider.thinking.levels.help")}</span>
      </div>
    </Show>
  )
}

function Choice(props: {
  name: string
  label: string
  detail?: string
  selected: boolean
  disabled: boolean
  onSelect: () => void
}) {
  return (
    <label class="relative inline-flex min-w-0">
      <input
        type="radio"
        name={props.name}
        checked={props.selected}
        disabled={props.disabled}
        aria-label={props.label}
        onChange={props.onSelect}
        class="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span
        class="inline-flex min-h-7 min-w-0 flex-wrap items-center gap-1 rounded-md border px-2 py-1 text-12-regular peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-v2-border-border-focus peer-disabled:opacity-50"
        classList={{
          "border-v2-border-border-focus bg-v2-background-bg-layer-02 text-text-strong": props.selected,
          "border-v2-border-border-base text-text-base peer-enabled:peer-hover:bg-v2-overlay-simple-overlay-hover":
            !props.selected,
        }}
      >
        <Show when={props.selected}>
          <Icon name="check" size="small" class="shrink-0" />
        </Show>
        <span>{props.label}</span>
        <Show when={props.detail}>
          <span class="text-text-base">· {props.detail}</span>
        </Show>
      </span>
    </label>
  )
}
