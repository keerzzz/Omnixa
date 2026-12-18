import type {
  LocationRef,
  ModelSourceSeed,
  ProviderDefinitionInfo,
  ProviderDefinitionSaveInput,
  ProviderDefinitionTargetRevision,
  ProviderDiscoveryRead,
} from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Collapsible } from "@omnixa/ui/collapsible"
import { useDialog } from "@omnixa/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "@omnixa/ui/dialog"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { Select } from "@omnixa/ui/select"
import { TextField } from "@omnixa/ui/text-field"
import { createEffect, For, onCleanup, Show, untrack } from "solid-js"
import { createStore, produce, reconcile } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { showToast } from "@/shell/notifications/toast"
import {
  type ModelOverrides,
  type ProviderProtocol,
  defaultThinkingLevelsByProtocol,
  protocolFromPackage,
  thinkingLevelsByProtocol,
} from "./form"
import {
  buildSingleModelOverridePatch,
  commonModalities,
  compatibilityBoolKeys,
  createModelOverrideDraft,
  createPriceTierRow,
  type DefinitionModel,
  emptyModelOverrideDraft,
  maxTokensFieldOptions,
  type ModelOverrideDraft,
  type ModelOverrideFieldErrors,
  modelOverridesFromDefinition,
  parseModalities,
  type PriceTierError,
  reasoningFieldPresets,
  toggleModality,
  toModelOverrides,
  type TriState,
  validateModelOverrideDraft,
} from "./model-override"

type Origins = ProviderDiscoveryRead["managed"][number]["origins"]

export type ModelOverrideDialogProps =
  | {
      readonly mode: "draft"
      readonly protocol?: ProviderProtocol
      readonly modelID: string
      readonly name: string
      readonly overrides?: ModelOverrides
      readonly seed?: ModelSourceSeed
      readonly original?: DefinitionModel
      readonly origins?: Origins
      readonly disabled?: boolean
      readonly onApply: (next: { readonly name: string; readonly overrides: ModelOverrides }) => void
    }
  | {
      readonly mode: "persisted"
      readonly providerID: string
      readonly modelID: string
      readonly modelName: string
      readonly protocol?: ProviderProtocol
      readonly runtimePackage?: string
      readonly targetPath?: string
      readonly directory?: string
      readonly defaultLocation?: boolean
      readonly onSaved?: () => void
    }

const triStateOptions: readonly TriState[] = ["auto", "true", "false"]
const reasoningModeOptions = ["auto", ...reasoningFieldPresets, "custom"] as const

export function ModelOverrideDialog(props: ModelOverrideDialogProps) {
  const dialog = useDialog()
  const language = useLanguage()
  const data = useData()
  const sdk = useServerSDK()
  const definitions = data.location.provider.definition
  const discovery = data.location.provider.discovery
  const lifetime = { active: true, readGeneration: 0, writeGeneration: 0 }

  const scope: { location?: LocationRef } = {
    location:
      props.mode === "persisted" && !props.defaultLocation && props.directory
        ? { directory: props.directory }
        : undefined,
  }

  const [state, setState] = createStore<{
    loading: boolean
    saving: boolean
    initialized: boolean
    confirmed: boolean
    error?: string
    conflict: boolean
    source?: ProviderDefinitionInfo
    target?: ProviderDefinitionTargetRevision
    request?: ProviderDefinitionSaveInput
    fieldErrors: ModelOverrideFieldErrors
    priceErrors: PriceTierError[]
  }>({
    loading: props.mode === "persisted",
    saving: false,
    initialized: props.mode === "draft",
    confirmed: false,
    conflict: false,
    fieldErrors: {},
    priceErrors: [],
  })

  const [draft, setDraft] = createStore<ModelOverrideDraft>(
    props.mode === "draft" ? createModelOverrideDraft(props.name, props.overrides) : emptyModelOverrideDraft(),
  )

  onCleanup(() => {
    lifetime.active = false
  })

  const currentRead = (api: typeof sdk.api, generation: number) =>
    lifetime.active && sdk.api === api && lifetime.readGeneration === generation

  const currentWrite = (api: typeof sdk.api, generation: number) =>
    lifetime.active && sdk.api === api && lifetime.writeGeneration === generation

  const syncAfterSave = async (providerID: string, isCurrent: () => boolean) => {
    definitions.invalidate(scope.location)
    data.location.provider.invalidate(scope.location)
    data.location.model.invalidate(scope.location)
    discovery.invalidate(providerID, undefined, scope.location)
    await Promise.all([
      definitions.sync(scope.location),
      data.location.provider.sync(scope.location),
      data.location.model.sync(scope.location),
    ])
    if (!isCurrent()) return
    if (props.mode === "persisted") props.onSaved?.()
    dialog.close()
    showToast({
      variant: "success",
      icon: "circle-check",
      title: language.t("provider.model.override.saved"),
    })
  }

  const protocol = (): ProviderProtocol | undefined => {
    if (props.mode === "draft") return props.protocol
    const source = state.source
    return protocolFromPackage(
      source?.definition.models?.[props.modelID]?.package ?? source?.definition.package ?? props.runtimePackage,
    )
  }

  const loadPersisted = async (api = sdk.api, options?: { reloadBase?: boolean }) => {
    if (props.mode !== "persisted") return
    const generation = ++lifetime.readGeneration
    setState({ loading: true, error: undefined })
    try {
      if (!scope.location) {
        await data.location.syncInfo()
        if (!currentRead(api, generation)) return
        scope.location = data.location.default()
      }
      if (state.confirmed) {
        ++lifetime.writeGeneration
        await syncAfterSave(props.providerID, () => currentRead(api, generation))
        return
      }
      definitions.invalidate(scope.location)
      await definitions.sync(scope.location)
      if (!currentRead(api, generation)) return
      const list = definitions.list(scope.location)
      if (!list) throw new Error(language.t("provider.custom.error.read"))
      const info = list.definitions.find(
        (entry) =>
          entry.providerID === props.providerID && (!props.targetPath || entry.target?.path === props.targetPath),
      )
      const target = list.targets.find((item) => item.path === (props.targetPath ?? info?.target?.path))
      if (
        state.request &&
        info?.definition.adoption?.submissionID === state.request.submissionID &&
        info.definition.adoption.phase === "ready"
      ) {
        ++lifetime.writeGeneration
        setState({ source: info, target, request: undefined, confirmed: true, conflict: false })
        await syncAfterSave(info.providerID, () => currentRead(api, generation))
        return
      }
      // Keep the CAS editing baseline aligned with the active draft; only update source/target
      // on initial load or an explicit reload after conflict so concurrent edits are never overwritten.
      if (!state.initialized || options?.reloadBase) {
        const modelDef = info?.definition.models?.[props.modelID]
        setState({ source: info, target, initialized: true, conflict: false })
        const effectiveProtocol = protocolFromPackage(
          modelDef?.package ?? info?.definition.package ?? props.runtimePackage,
        )
        setDraft(
          reconcile(
            createModelOverrideDraft(modelDef?.name ?? "", modelOverridesFromDefinition(modelDef, effectiveProtocol)),
          ),
        )
      }
      void discovery.sync(props.providerID, undefined, scope.location).catch(() => undefined)
    } catch (error) {
      if (!currentRead(api, generation)) return
      setState("error", error instanceof Error ? error.message : String(error))
    } finally {
      if (currentRead(api, generation)) setState({ loading: false, saving: false })
    }
  }

  createEffect(() => {
    if (props.mode !== "persisted") return
    const api = sdk.api
    if (sdk.connection.status() !== "connected") return
    untrack(() => void loadPersisted(api))
  })

  const origins = (): Origins | undefined => {
    if (props.mode === "draft") return props.origins
    const list = discovery.get(props.providerID, undefined, scope.location)
    return list?.managed.find((item) => item.ref.id === props.modelID)?.origins
  }

  const originText = (value: string | undefined) => (value ? language.t("provider.model.origin." + value) : undefined)

  const busy = () => state.loading || state.saving
  const disabled = () =>
    props.mode === "draft" ? Boolean(props.disabled) : busy() || state.request !== undefined || state.confirmed

  const restoreAuto = () => {
    setDraft(reconcile(emptyModelOverrideDraft()))
    setState({ fieldErrors: {}, priceErrors: [], error: undefined })
  }

  const thinkingModes = (): readonly ("auto" | "preserve" | "custom" | "hidden")[] =>
    protocol() ? ["auto", "preserve", "custom", "hidden"] : ["auto", "preserve", "hidden"]

  const setThinkingMode = (mode: "auto" | "preserve" | "custom" | "hidden") => {
    if (draft.thinkingMode === mode) return
    setDraft("thinkingMode", mode)
    if (mode === "custom") {
      const current = protocol()
      if (current && draft.thinkingLevels.length === 0)
        setDraft("thinkingLevels", [...defaultThinkingLevelsByProtocol[current]])
    }
  }

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()

    if (props.mode === "draft") {
      if (props.disabled) return
      const check = validateModelOverrideDraft({
        modelID: props.modelID,
        draft,
        original: props.original,
        seed: props.seed,
        protocol: props.protocol,
        t: language.t,
      })
      setState({ fieldErrors: check.fieldErrors, priceErrors: check.priceErrors, error: undefined })
      if (!check.valid) return
      props.onApply(toModelOverrides(draft))
      dialog.close()
      return
    }

    if (busy()) return
    const api = sdk.api
    const generation = ++lifetime.writeGeneration

    if (state.confirmed) {
      setState({ saving: true, error: undefined })
      try {
        await syncAfterSave(props.providerID, () => currentWrite(api, generation))
      } catch (error) {
        if (!currentWrite(api, generation)) return
        setState("error", error instanceof Error ? error.message : String(error))
      } finally {
        if (currentWrite(api, generation)) setState("saving", false)
      }
      return
    }

    const buildRequest = (): ProviderDefinitionSaveInput | undefined => {
      if (state.request) return state.request
      const info = state.source
      const target = state.target
      if (!info || !target?.writable) return undefined
      const built = buildSingleModelOverridePatch({
        info,
        modelID: props.modelID,
        draft,
        protocol: protocol(),
        t: language.t,
      })
      setState({ fieldErrors: built.fieldErrors, priceErrors: built.priceErrors, error: undefined, conflict: false })
      if (!built.patch) return undefined
      return {
        providerID: info.providerID,
        submissionID: crypto.randomUUID(),
        target: { scope: target.scope, path: target.path },
        expectedDigest: target.digest,
        patch: built.patch,
        credential: { type: "keep" },
      }
    }

    const request = buildRequest()
    if (!request) return

    setState({ saving: true, request, error: undefined, conflict: false })
    try {
      const response = await api.provider.definition.save({
        ...request,
        location: scope.location,
      })
      if (!currentWrite(api, generation)) return
      if (response.data.info && response.data.definition.status !== "conflict") {
        setState("source", response.data.info)
      }
      if (response.data.definition.status === "conflict") {
        setState({
          request: undefined,
          conflict: true,
          error: response.data.definition.message ?? language.t("provider.model.override.conflict"),
        })
        return
      }
      if (response.data.definition.status === "failed") {
        setState({
          request: undefined,
          error: response.data.definition.message ?? language.t("provider.custom.status.failed"),
        })
        return
      }
      if (response.data.info?.definition.adoption && response.data.info.definition.adoption.phase !== "ready") {
        setState("error", response.data.catalog.message ?? language.t("provider.custom.resume"))
        return
      }
      setState({ request: undefined, confirmed: true })
      await syncAfterSave(request.providerID, () => currentWrite(api, generation))
    } catch (error) {
      if (!currentWrite(api, generation)) return
      setState("error", error instanceof Error ? error.message : String(error))
    } finally {
      if (currentWrite(api, generation)) setState("saving", false)
    }
  }

  const title = () =>
    props.mode === "persisted"
      ? language.t("provider.model.edit", { model: props.modelName })
      : language.t("provider.model.edit", {
          model: props.name.trim() || props.modelID || language.t("provider.model.overrides"),
        })

  const hasCompatibilityOverride = () =>
    draft.compatibility.reasoningFieldMode !== "auto" ||
    draft.compatibility.maxTokensField !== "auto" ||
    compatibilityBoolKeys.some((key) => draft.compatibility[key] !== "auto")

  const hasPricingOverride = () =>
    draft.pricing.tiers.length > 0 || draft.quoteValidFrom.trim().length > 0 || draft.quoteValidUntil.trim().length > 0

  return (
    <Dialog size="large" preventBackdropDismiss>
      <DialogHeader closeLabel={language.t("common.close")}>
        <DialogTitle>{title()}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <div class="flex max-h-[68vh] flex-col gap-5 overflow-y-auto px-2.5 pb-3">
          <form onSubmit={(event) => void submit(event)} class="flex flex-col gap-5 px-2.5 pb-4">
            <Show when={state.error || state.conflict}>
              <div
                role="alert"
                class="flex flex-col gap-2 rounded-md border border-v2-border-border-base p-3 text-13-regular text-text-base"
              >
                <span>{state.error ?? language.t("provider.model.override.conflict")}</span>
                <Show when={props.mode === "persisted"}>
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    class="self-start"
                    onClick={() => void loadPersisted(sdk.api, { reloadBase: state.conflict })}
                    disabled={state.loading || state.saving}
                  >
                    {language.t(
                      state.conflict
                        ? "provider.model.override.conflict.reload"
                        : state.request
                          ? "provider.custom.readback"
                          : "common.retry",
                    )}
                  </Button>
                </Show>
              </div>
            </Show>
            <Show
              when={props.mode === "persisted" && !state.error && !state.confirmed && state.request && !state.saving}
            >
              <div
                role="status"
                class="flex flex-col gap-2 rounded-md border border-v2-border-border-base p-3 text-13-regular text-text-base"
              >
                <span>{language.t("provider.custom.resume")}</span>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  class="self-start"
                  onClick={() => void loadPersisted()}
                  disabled={state.loading || state.saving}
                >
                  {language.t("provider.custom.readback")}
                </Button>
              </div>
            </Show>
            <Show when={state.confirmed}>
              <p role="status" class="text-13-regular text-text-base">
                {language.t("provider.custom.readback.saved")}
              </p>
            </Show>

            <div class="flex items-center justify-between gap-3 border-b border-border-weak-base pb-3">
              <div class="flex min-w-0 flex-col gap-0.5">
                <span class="text-13-medium text-text-strong break-all">{props.modelID}</span>
                <Show when={props.mode === "persisted" && state.target}>
                  {(target) => (
                    <span class="text-12-regular text-text-weak break-all">
                      {language.t("provider.custom.scope." + target().scope)} · {target().path}
                    </span>
                  )}
                </Show>
              </div>
              <Button type="button" size="small" variant="ghost" onClick={restoreAuto} disabled={disabled()}>
                {language.t("provider.model.restoreAuto")}
              </Button>
            </div>

            <section class="flex flex-col gap-4" aria-label={language.t("provider.model.override.section.identity")}>
              <h3 class="text-14-medium text-text-strong">{language.t("provider.model.override.section.identity")}</h3>
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <TextField
                  label={language.t("provider.custom.models.name.label")}
                  value={draft.name}
                  placeholder={language.t("provider.model.override.auto")}
                  description={originText(origins()?.name)}
                  onChange={(value) => setDraft("name", value)}
                  disabled={disabled()}
                />
                <TextField
                  label={language.t("provider.model.override.family")}
                  value={draft.family}
                  placeholder={language.t("provider.model.override.auto")}
                  description={originText(origins()?.family)}
                  onChange={(value) => setDraft("family", value)}
                  disabled={disabled()}
                />
              </div>

              <div class="flex flex-col gap-2">
                <span class="text-13-medium text-text-base">{language.t("provider.model.override.tools")}</span>
                <Select
                  options={["auto", "supported", "unsupported"] as const}
                  current={draft.tools}
                  label={(value) => language.t("provider.model.override." + value)}
                  onSelect={(value) => {
                    if (value) setDraft("tools", value)
                  }}
                  disabled={disabled()}
                  aria-label={language.t("provider.model.override.tools")}
                />
                <Show when={origins()?.capabilities?.tools}>
                  {(value) => <p class="text-12-regular text-text-weak">{originText(value())}</p>}
                </Show>
              </div>

              <For each={["input", "output"] as const}>
                {(field) => {
                  const active = () => new Set(parseModalities(draft[field]))
                  return (
                    <div class="flex flex-col gap-2">
                      <TextField
                        label={language.t("provider.model.override." + field)}
                        value={draft[field]}
                        placeholder={language.t("provider.model.override.auto")}
                        description={language.t("provider.model.override.modalities")}
                        onChange={(value) => setDraft(field, value)}
                        disabled={disabled()}
                      />
                      <div
                        class="flex flex-wrap gap-1.5"
                        role="group"
                        aria-label={`${language.t("provider.model.override." + field)} · ${language.t("provider.model.override.modalities.quick")}`}
                      >
                        <For each={commonModalities}>
                          {(modality) => {
                            const selected = () => active().has(modality)
                            return (
                              <button
                                type="button"
                                disabled={disabled()}
                                aria-pressed={selected()}
                                onClick={() => setDraft(field, toggleModality(draft[field], modality))}
                                class="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-12-regular transition-colors focus-visible:border-v2-border-border-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                                classList={{
                                  "border-v2-border-border-focus bg-v2-background-bg-layer-02 text-text-strong":
                                    selected(),
                                  "border-v2-border-border-base bg-transparent text-text-base hover:bg-v2-overlay-simple-overlay-hover":
                                    !selected(),
                                }}
                              >
                                <Icon name={selected() ? "check" : "plus-small"} size="small" class="shrink-0" />
                                <span>{modality}</span>
                              </button>
                            )
                          }}
                        </For>
                      </div>
                      <Show when={origins()?.capabilities?.[field]}>
                        {(value) => <p class="text-12-regular text-text-weak">{originText(value())}</p>}
                      </Show>
                    </div>
                  )
                }}
              </For>
            </section>

            <section
              class="flex flex-col gap-3 border-t border-border-weak-base pt-4"
              aria-label={language.t("provider.thinking.label")}
            >
              <h3 class="text-14-medium text-text-strong">{language.t("provider.thinking.label")}</h3>
              <div class="flex flex-wrap gap-2" role="radiogroup" aria-label={language.t("provider.thinking.mode")}>
                <For each={thinkingModes()}>
                  {(mode) => {
                    const selected = () => draft.thinkingMode === mode
                    return (
                      <button
                        type="button"
                        role="radio"
                        aria-checked={selected()}
                        disabled={disabled()}
                        onClick={() => setThinkingMode(mode)}
                        class="min-w-0 rounded-md border px-2.5 py-1.5 text-12-regular transition-colors focus-visible:border-v2-border-border-focus focus-visible:outline-none focus-visible:[box-shadow:inset_0_0_0_1px_var(--v2-border-border-focus)] disabled:cursor-not-allowed disabled:opacity-50"
                        classList={{
                          "border-v2-border-border-focus bg-v2-background-bg-layer-02 text-text-strong": selected(),
                          "border-v2-border-border-base bg-transparent text-text-base hover:bg-v2-overlay-simple-overlay-hover":
                            !selected(),
                        }}
                      >
                        {language.t("provider.thinking.mode." + mode)}
                      </button>
                    )
                  }}
                </For>
              </div>
              <Show when={draft.thinkingMode === "preserve"}>
                <div class="flex flex-col gap-2 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 p-3 text-12-regular text-text-base">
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
                    <div
                      class="flex flex-wrap gap-1.5"
                      role="group"
                      aria-label={language.t("provider.thinking.levels")}
                    >
                      <For each={thinkingLevelsByProtocol[current()]}>
                        {(level) => {
                          const selected = () => draft.thinkingLevels.includes(level)
                          return (
                            <button
                              type="button"
                              disabled={disabled()}
                              aria-pressed={selected()}
                              onClick={() =>
                                setDraft("thinkingLevels", (levels) =>
                                  selected() ? levels.filter((item) => item !== level) : [...levels, level],
                                )
                              }
                              class="inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-12-regular transition-colors focus-visible:border-v2-border-border-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                              classList={{
                                "border-v2-border-border-focus bg-v2-background-bg-layer-02 text-text-strong":
                                  selected(),
                                "border-v2-border-border-base bg-transparent text-text-base hover:bg-v2-overlay-simple-overlay-hover":
                                  !selected(),
                              }}
                            >
                              <Icon name={selected() ? "check" : "plus-small"} size="small" class="shrink-0" />
                              <span>{level}</span>
                            </button>
                          )
                        }}
                      </For>
                    </div>
                    <Show when={current() === "google"}>
                      <p class="text-12-regular text-text-weak">{language.t("provider.thinking.google.note")}</p>
                    </Show>
                    <Show when={draft.thinkingLevels.length === 0}>
                      <p class="text-12-regular text-text-weak">{language.t("provider.thinking.levels.empty")}</p>
                    </Show>
                  </div>
                )}
              </Show>
              <Show when={!protocol() && draft.thinkingMode === "custom"}>
                <p class="text-12-regular text-text-weak">{language.t("provider.thinking.protocol.unsupported")}</p>
              </Show>
            </section>

            <section
              class="flex flex-col gap-4 border-t border-border-weak-base pt-4"
              aria-label={language.t("provider.model.override.section.limits")}
            >
              <h3 class="text-14-medium text-text-strong">{language.t("provider.model.override.section.limits")}</h3>
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <For
                  each={
                    [
                      { field: "context", key: "context" },
                      { field: "inputLimit", key: "input" },
                      { field: "outputLimit", key: "output" },
                    ] as const
                  }
                >
                  {({ field, key }) => (
                    <TextField
                      label={language.t("provider.model.override." + field)}
                      value={draft[field]}
                      inputmode="numeric"
                      placeholder={language.t("provider.model.override.auto")}
                      description={originText(origins()?.limit?.[key])}
                      onChange={(value) => {
                        setDraft(field, value)
                        setState("fieldErrors", field, undefined)
                      }}
                      validationState={state.fieldErrors[field] ? "invalid" : undefined}
                      error={state.fieldErrors[field]}
                      disabled={disabled()}
                    />
                  )}
                </For>
              </div>
            </section>

            <Collapsible variant="ghost" forceMount defaultOpen={hasCompatibilityOverride()}>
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

            <Collapsible variant="ghost" forceMount defaultOpen={hasPricingOverride()}>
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
                                setState(
                                  "priceErrors",
                                  produce((errors) => {
                                    errors.splice(index(), 1)
                                  }),
                                )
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
                                setState("priceErrors", index(), "input", undefined)
                              }}
                              validationState={state.priceErrors[index()]?.input ? "invalid" : undefined}
                              error={state.priceErrors[index()]?.input}
                              disabled={disabled()}
                            />
                            <TextField
                              label={language.t("provider.model.override.pricing.output")}
                              inputmode="decimal"
                              value={tier.output}
                              onChange={(value) => {
                                setDraft("pricing", "tiers", index(), "output", value)
                                setDraft("quoteReset", false)
                                setState("priceErrors", index(), "output", undefined)
                              }}
                              validationState={state.priceErrors[index()]?.output ? "invalid" : undefined}
                              error={state.priceErrors[index()]?.output}
                              disabled={disabled()}
                            />
                            <TextField
                              label={language.t("provider.model.override.pricing.cacheRead")}
                              inputmode="decimal"
                              value={tier.cacheRead}
                              onChange={(value) => {
                                setDraft("pricing", "tiers", index(), "cacheRead", value)
                                setDraft("quoteReset", false)
                                setState("priceErrors", index(), "cacheRead", undefined)
                              }}
                              validationState={state.priceErrors[index()]?.cacheRead ? "invalid" : undefined}
                              error={state.priceErrors[index()]?.cacheRead}
                              disabled={disabled()}
                            />
                            <TextField
                              label={language.t("provider.model.override.pricing.cacheWrite")}
                              inputmode="decimal"
                              value={tier.cacheWrite}
                              onChange={(value) => {
                                setDraft("pricing", "tiers", index(), "cacheWrite", value)
                                setDraft("quoteReset", false)
                                setState("priceErrors", index(), "cacheWrite", undefined)
                              }}
                              validationState={state.priceErrors[index()]?.cacheWrite ? "invalid" : undefined}
                              error={state.priceErrors[index()]?.cacheWrite}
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
                              setState("priceErrors", index(), "tierSize", undefined)
                            }}
                            validationState={state.priceErrors[index()]?.tierSize ? "invalid" : undefined}
                            error={state.priceErrors[index()]?.tierSize}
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
                        setState("fieldErrors", "quoteValidFrom", undefined)
                      }}
                      validationState={state.fieldErrors.quoteValidFrom ? "invalid" : undefined}
                      error={state.fieldErrors.quoteValidFrom}
                      disabled={disabled()}
                    />
                    <TextField
                      label={language.t("provider.model.override.quoteValidUntil")}
                      value={draft.quoteValidUntil}
                      description={language.t("provider.model.override.quoteDate")}
                      onChange={(value) => {
                        setDraft("quoteValidUntil", value)
                        setDraft("quoteReset", false)
                        setState("fieldErrors", "quoteValidUntil", undefined)
                      }}
                      validationState={state.fieldErrors.quoteValidUntil ? "invalid" : undefined}
                      error={state.fieldErrors.quoteValidUntil}
                      disabled={disabled()}
                    />
                  </div>
                </div>
              </Collapsible.Content>
            </Collapsible>

            <div class="flex flex-wrap items-center gap-2 border-t border-border-weak-base pt-4">
              <Button
                type="submit"
                size="large"
                variant="contrast"
                disabled={
                  props.mode === "draft"
                    ? Boolean(props.disabled)
                    : busy() || (!state.request && !state.confirmed && !state.target?.writable)
                }
              >
                {language.t(
                  state.saving
                    ? "common.saving"
                    : props.mode === "persisted"
                      ? state.confirmed
                        ? "provider.discovery.refresh"
                        : state.request
                          ? "provider.custom.continue"
                          : "common.save"
                      : "provider.model.override.apply",
                )}
              </Button>
              <Button type="button" variant="ghost" onClick={() => dialog.close()}>
                {language.t("common.cancel")}
              </Button>
            </div>
          </form>
        </div>
      </DialogBody>
    </Dialog>
  )
}
