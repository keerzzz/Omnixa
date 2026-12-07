import {
  isConflictError,
  type AssetPlacementScope,
  type AssistantPresetInvalidEntry,
  type AssistantPresetLinkedAssetRef,
  type AssistantPresetPreset,
  type AssistantPresetRecommendedAgent,
  type AssistantPresetWorkspaceWriteMode,
  type MCPAssetSummary,
  type PromptAssetSummary,
  type SkillAssetSummary,
} from "@omnixa/client/promise"
import { Badge } from "@omnixa/ui/badge"
import { Button } from "@omnixa/ui/button"
import { TextField } from "@omnixa/ui/text-field"
import { errorMessage } from "@omnixa/util/error"
import { createEffect, createMemo, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerCtx } from "@/runtime/server/runtime"

type LinkableKind = "prompt" | "skill" | "mcp"

type PresetFormState = {
  open: boolean
  mode: "create" | "edit"
  scope: AssetPlacementScope
  relativePath: string
  baseRevision: string | undefined
  conflict: boolean
  id: string
  title: string
  description: string
  guidance: string
  recommendedAgent: AssistantPresetRecommendedAgent
  kb: boolean
  memory: boolean
  reminders: boolean
  websearch: boolean
  workspaceWrite: AssistantPresetWorkspaceWriteMode
  linkedAssets: AssistantPresetLinkedAssetRef[]
}

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)

const makeInitialForm = (hasDirectory: boolean): PresetFormState => ({
  open: false,
  mode: "create",
  scope: hasDirectory ? "project" : "global",
  relativePath: "",
  baseRevision: undefined,
  conflict: false,
  id: "",
  title: "",
  description: "",
  guidance: "",
  recommendedAgent: "meta",
  kb: true,
  memory: true,
  reminders: true,
  websearch: true,
  workspaceWrite: "deny",
  linkedAssets: [],
})

export function AssistantPresetsWorkbench(props: {
  context: ServerCtx
  directory?: string
  active?: boolean
  canUse?: boolean
  promptAssetsAvailable?: boolean
  skillAssetsAvailable?: boolean
  onUsePreset?: (preset: AssistantPresetPreset) => void
}) {
  return (
    <Show when={props.active !== false}>
      <ActivePresetsWorkbench
        context={props.context}
        directory={props.directory}
        canUse={props.canUse}
        promptAssetsAvailable={props.promptAssetsAvailable}
        skillAssetsAvailable={props.skillAssetsAvailable}
        onUsePreset={props.onUsePreset}
      />
    </Show>
  )
}

function ActivePresetsWorkbench(props: {
  context: ServerCtx
  directory?: string
  canUse?: boolean
  promptAssetsAvailable?: boolean
  skillAssetsAvailable?: boolean
  onUsePreset?: (preset: AssistantPresetPreset) => void
}) {
  const language = useLanguage()
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())

  const [state, set] = createStore<{
    presets: readonly AssistantPresetPreset[]
    invalid: readonly AssistantPresetInvalidEntry[]
    prompts: readonly PromptAssetSummary[]
    skills: readonly SkillAssetSummary[]
    mcps: readonly MCPAssetSummary[]
    status: "loading" | "ready" | "failed"
    error: string
    notice: string
    saving: boolean
    busyID: string
    confirmDeleteKey: string
    assetKind: LinkableKind
    assetSelection: string
    form: PresetFormState
  }>({
    presets: [],
    invalid: [],
    prompts: [],
    skills: [],
    mcps: [],
    status: "loading",
    error: "",
    notice: "",
    saving: false,
    busyID: "",
    confirmDeleteKey: "",
    assetKind: "prompt",
    assetSelection: "",
    form: makeInitialForm(Boolean(props.directory)),
  })

  let loadSeq = 0

  const refresh = async () => {
    const seq = ++loadSeq
    const attempt = props.context.sdk.connection.attempt()
    const directory = props.directory
    const options = { signal: lifetime.signal }
    set({ status: "loading", error: "" })
    try {
      const [presetList, promptList, skillList, mcpList] = await Promise.all([
        props.context.sdk.api["assistant-preset"].list(directory ? { directory } : undefined, options),
        directory && props.promptAssetsAvailable !== false
          ? props.context.sdk.api["prompt-asset"]
              .list({ directory }, options)
              .catch(() => ({ assets: [] as PromptAssetSummary[] }))
          : Promise.resolve({ assets: [] as PromptAssetSummary[] }),
        directory && props.skillAssetsAvailable !== false
          ? props.context.sdk.api["skill-asset"]
              .list({ directory }, options)
              .catch(() => ({ assets: [] as SkillAssetSummary[] }))
          : Promise.resolve({ assets: [] as SkillAssetSummary[] }),
        directory
          ? props.context.sdk.api["mcp-asset"]
              .list({ directory }, options)
              .catch(() => ({ assets: [] as MCPAssetSummary[] }))
          : Promise.resolve({ assets: [] as MCPAssetSummary[] }),
      ])
      if (lifetime.signal.aborted || seq !== loadSeq || props.context.sdk.connection.attempt() !== attempt) return
      set({
        presets: presetList.presets,
        invalid: presetList.invalid,
        prompts: promptList.assets,
        skills: skillList.assets,
        mcps: mcpList.assets,
        status: "ready",
      })
    } catch (cause) {
      if (lifetime.signal.aborted || seq !== loadSeq || props.context.sdk.connection.attempt() !== attempt) return
      set({ status: "failed", error: errorMessage(cause, language.t("home.assistant.presets.error")) })
    }
  }

  createEffect(() => {
    props.directory
    props.context.sdk.connection.attempt()
    void refresh()
  })

  const availableAssetsForKind = createMemo(() => {
    if (state.assetKind === "prompt") {
      return state.prompts.map((item) => ({
        key: `prompt:${item.relativePath}`,
        label: `${item.name} (${item.relativePath})`,
        ref: {
          kind: "prompt" as const,
          relativePath: item.relativePath,
          revision: item.revision,
        } satisfies AssistantPresetLinkedAssetRef,
      }))
    }
    if (state.assetKind === "skill") {
      return state.skills.map((item) => ({
        key: `skill:${item.relativePath}`,
        label: `${item.name} (${item.relativePath})`,
        ref: {
          kind: "skill" as const,
          relativePath: item.relativePath,
          revision: item.revision,
        } satisfies AssistantPresetLinkedAssetRef,
      }))
    }
    return state.mcps.map((item) => ({
      key: `mcp:${item.relativePath}`,
      label: `${item.name} (${item.relativePath})`,
      ref: {
        kind: "mcp" as const,
        relativePath: item.relativePath,
        revision: item.revision,
      } satisfies AssistantPresetLinkedAssetRef,
    }))
  })

  const openCreateForm = () => {
    set({
      form: { ...makeInitialForm(Boolean(props.directory)), open: true },
      error: "",
      notice: "",
      confirmDeleteKey: "",
    })
  }

  const openEditOrClone = (preset: AssistantPresetPreset, mode: "edit" | "create") => {
    const scope: AssetPlacementScope =
      mode === "edit" && preset.origin && preset.origin !== "builtin"
        ? preset.origin
        : props.directory
          ? "project"
          : "global"
    const nextID = mode === "create" ? `${preset.id}-copy` : preset.id
    set({
      form: {
        open: true,
        mode,
        scope,
        relativePath: mode === "edit" ? (preset.relativePath ?? `${preset.id}.md`) : "",
        baseRevision: mode === "edit" ? preset.revision : undefined,
        conflict: false,
        id: nextID,
        title: mode === "create" ? `${preset.title} (Copy)` : preset.title,
        description: preset.description,
        guidance: preset.guidance,
        recommendedAgent: preset.recommendedAgent ?? "meta",
        kb: preset.capabilities?.kb ?? true,
        memory: preset.capabilities?.memory ?? true,
        reminders: preset.capabilities?.reminders ?? true,
        websearch: preset.capabilities?.websearch ?? true,
        workspaceWrite: preset.capabilities?.workspaceWrite ?? "deny",
        linkedAssets: [...(preset.linkedAssets ?? [])],
      },
      error: "",
      notice: "",
      confirmDeleteKey: "",
    })
  }

  const attachSelectedAsset = () => {
    const match = availableAssetsForKind().find((item) => item.key === state.assetSelection)
    if (!match) return
    const exists = state.form.linkedAssets.some(
      (item) => item.kind === match.ref.kind && item.relativePath === match.ref.relativePath,
    )
    if (exists) return
    set("form", "linkedAssets", [...state.form.linkedAssets, match.ref])
  }

  const removeLinkedAsset = (index: number) => {
    set(
      "form",
      "linkedAssets",
      state.form.linkedAssets.filter((_, idx) => idx !== index),
    )
  }

  const saveForm = async (overwrite = false) => {
    const resolvedID = (state.form.id.trim() || slugify(state.form.title)).trim()
    const title = state.form.title.trim()
    const description = state.form.description.trim()
    const guidance = state.form.guidance.trim()
    if (!resolvedID || !title || !description || !guidance || state.saving) return
    const scope = !props.directory ? "global" : state.form.scope
    const relativePath = state.form.relativePath.trim() || `${resolvedID}.md`
    set({ saving: true, error: "", notice: "" })
    try {
      await props.context.sdk.api["assistant-preset"].apply(
        {
          ...(props.directory ? { directory: props.directory } : {}),
          scope,
          relativePath,
          baseRevision: overwrite ? undefined : state.form.baseRevision,
          overwrite: overwrite || state.form.mode === "edit",
          candidate: {
            id: resolvedID,
            title,
            description,
            guidance,
            recommendedAgent: state.form.recommendedAgent,
            capabilities: {
              kb: state.form.kb,
              memory: state.form.memory,
              reminders: state.form.reminders,
              websearch: state.form.websearch,
              workspaceWrite: state.form.workspaceWrite,
            },
            ...(state.form.linkedAssets.length > 0 ? { linkedAssets: state.form.linkedAssets } : {}),
          },
        },
        { signal: lifetime.signal },
      )
      if (lifetime.signal.aborted) return
      set({
        form: makeInitialForm(Boolean(props.directory)),
        notice: language.t("home.assistant.presets.saved"),
      })
      await refresh()
    } catch (cause) {
      if (lifetime.signal.aborted) return
      if (isConflictError(cause)) {
        set("form", "conflict", true)
      }
      set("error", errorMessage(cause, String(cause)))
    } finally {
      if (!lifetime.signal.aborted) set("saving", false)
    }
  }

  const togglePreference = async (preset: AssistantPresetPreset, patch: { pinned?: boolean; enabled?: boolean }) => {
    if (state.busyID) return
    const prefScope: "global" | "location" = preset.origin === "global" || !props.directory ? "global" : "location"
    set({ busyID: preset.id, error: "", notice: "" })
    try {
      await props.context.sdk.api["assistant-preset"].preferences(
        {
          ...(props.directory ? { directory: props.directory } : {}),
          id: preset.id,
          scope: prefScope,
          ...patch,
        },
        { signal: lifetime.signal },
      )
      if (!lifetime.signal.aborted) await refresh()
    } catch (cause) {
      if (!lifetime.signal.aborted) set("error", errorMessage(cause, String(cause)))
    } finally {
      if (!lifetime.signal.aborted) set("busyID", "")
    }
  }

  const deletePreset = async (preset: AssistantPresetPreset) => {
    if (!preset.origin || preset.origin === "builtin" || !preset.relativePath || state.busyID) return
    set({ busyID: preset.id, error: "", notice: "" })
    try {
      await props.context.sdk.api["assistant-preset"].remove(
        {
          ...(props.directory ? { directory: props.directory } : {}),
          scope: preset.origin,
          relativePath: preset.relativePath,
          baseRevision: preset.revision,
        },
        { signal: lifetime.signal },
      )
      if (lifetime.signal.aborted) return
      set("confirmDeleteKey", "")
      await refresh()
    } catch (cause) {
      if (!lifetime.signal.aborted) set("error", errorMessage(cause, String(cause)))
    } finally {
      if (!lifetime.signal.aborted) set("busyID", "")
    }
  }

  const scopes = createMemo((): readonly AssetPlacementScope[] =>
    props.directory ? ["global", "project", "location"] : ["global"],
  )

  return (
    <section
      data-component="assistant-presets-workbench"
      aria-label={language.t("home.assistant.presets.title")}
      class="flex min-w-0 flex-col gap-4 py-3"
    >
      <header class="flex flex-wrap items-start justify-between gap-2">
        <div class="flex flex-col gap-0.5">
          <h3 class="text-14-medium text-text-strong">{language.t("home.assistant.presets.title")}</h3>
          <p class="text-12-regular text-text-weak">{language.t("home.assistant.presets.description")}</p>
        </div>
        <div class="flex items-center gap-2">
          <Button
            type="button"
            size="small"
            variant="ghost"
            disabled={state.status === "loading"}
            onClick={() => void refresh()}
          >
            {language.t("home.assistant.presets.refresh")}
          </Button>
          <Button
            type="button"
            size="small"
            variant="contrast"
            data-action="assistant-preset-new"
            onClick={openCreateForm}
          >
            {language.t("home.assistant.presets.new")}
          </Button>
        </div>
      </header>

      <Show when={state.error}>
        <p role="alert" class="text-12-regular text-text-feedback-error">
          {state.error}
        </p>
      </Show>
      <Show when={state.notice}>
        <p role="status" class="text-12-regular text-[var(--v2-state-fg-success)]">
          {state.notice}
        </p>
      </Show>
      <Show when={state.invalid.length > 0}>
        <div role="alert" class="rounded-lg border border-border-base bg-surface-raised-base p-3 text-12-regular">
          <p class="font-medium text-text-strong">
            {language.t("home.assistant.presets.invalidBanner", { count: state.invalid.length })}
          </p>
          <ul class="mt-1 list-disc pl-5 text-text-weak">
            <For each={state.invalid}>
              {(entry) => (
                <li>
                  {entry.scope} · {entry.relativePath}: {entry.message}
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>

      <Show when={state.form.open}>
        <div
          data-slot="assistant-preset-form"
          class="flex flex-col gap-3 rounded-lg border border-border-base bg-surface-raised-base p-4"
        >
          <h4 class="text-14-medium text-text-strong">
            {state.form.mode === "edit"
              ? language.t("home.assistant.presets.formEdit", { id: state.form.id })
              : language.t("home.assistant.presets.formCreate")}
          </h4>
          <div class="grid gap-3 sm:grid-cols-2">
            <div class="flex flex-col gap-1">
              <span class="text-12-medium text-text-weak">{language.t("home.assistant.presets.scope")}</span>
              <div
                class="flex flex-wrap gap-1.5"
                role="radiogroup"
                aria-label={language.t("home.assistant.presets.scope")}
              >
                <For each={scopes()}>
                  {(sc) => (
                    <Button
                      type="button"
                      size="small"
                      variant={state.form.scope === sc ? "neutral" : "outline"}
                      disabled={state.form.mode === "edit"}
                      aria-checked={state.form.scope === sc}
                      role="radio"
                      onClick={() => set("form", "scope", sc)}
                    >
                      {language.t(`home.assistant.presets.origin.${sc}`)}
                    </Button>
                  )}
                </For>
              </div>
            </div>
            <div class="flex flex-col gap-1">
              <span class="text-12-medium text-text-weak">{language.t("home.assistant.presets.agent")}</span>
              <div
                class="flex flex-wrap gap-1.5"
                role="radiogroup"
                aria-label={language.t("home.assistant.presets.agent")}
              >
                <For each={["meta", "build", "plan"] as const}>
                  {(ag) => (
                    <Button
                      type="button"
                      size="small"
                      variant={state.form.recommendedAgent === ag ? "neutral" : "outline"}
                      aria-checked={state.form.recommendedAgent === ag}
                      role="radio"
                      onClick={() => set("form", "recommendedAgent", ag)}
                    >
                      {ag}
                    </Button>
                  )}
                </For>
              </div>
            </div>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <TextField
              label={language.t("home.assistant.presets.titleLabel")}
              value={state.form.title}
              disabled={state.saving}
              onChange={(next) => {
                set("form", "title", next)
                if (state.form.mode === "create" && !state.form.id) {
                  set("form", "id", slugify(next))
                }
              }}
            />
            <TextField
              label={language.t("home.assistant.presets.id")}
              value={state.form.id}
              disabled={state.saving || state.form.mode === "edit"}
              onChange={(next) => set("form", "id", slugify(next))}
            />
          </div>

          <TextField
            label={language.t("home.assistant.presets.descriptionLabel")}
            value={state.form.description}
            disabled={state.saving}
            onChange={(next) => set("form", "description", next)}
          />

          <TextField
            label={language.t("home.assistant.presets.guidance")}
            multiline
            rows={5}
            value={state.form.guidance}
            disabled={state.saving}
            onChange={(next) => set("form", "guidance", next)}
          />

          <div class="flex flex-col gap-2">
            <span class="text-12-medium text-text-weak">{language.t("home.assistant.presets.capabilities")}</span>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="small"
                variant={state.form.kb ? "neutral" : "outline"}
                aria-pressed={state.form.kb}
                onClick={() => set("form", "kb", !state.form.kb)}
              >
                {language.t("home.assistant.presets.cap.kb")}
              </Button>
              <Button
                type="button"
                size="small"
                variant={state.form.memory ? "neutral" : "outline"}
                aria-pressed={state.form.memory}
                onClick={() => set("form", "memory", !state.form.memory)}
              >
                {language.t("home.assistant.presets.cap.memory")}
              </Button>
              <Button
                type="button"
                size="small"
                variant={state.form.reminders ? "neutral" : "outline"}
                aria-pressed={state.form.reminders}
                onClick={() => set("form", "reminders", !state.form.reminders)}
              >
                {language.t("home.assistant.presets.cap.reminders")}
              </Button>
              <Button
                type="button"
                size="small"
                variant={state.form.websearch ? "neutral" : "outline"}
                aria-pressed={state.form.websearch}
                onClick={() => set("form", "websearch", !state.form.websearch)}
              >
                {language.t("home.assistant.presets.cap.websearch")}
              </Button>
              <Button
                type="button"
                size="small"
                variant={state.form.workspaceWrite === "ask" ? "neutral" : "outline"}
                aria-pressed={state.form.workspaceWrite === "ask"}
                onClick={() => set("form", "workspaceWrite", state.form.workspaceWrite === "ask" ? "deny" : "ask")}
              >
                {language.t("home.assistant.presets.cap.workspaceWrite")}:{" "}
                {language.t(
                  state.form.workspaceWrite === "ask"
                    ? "home.assistant.presets.cap.writeAsk"
                    : "home.assistant.presets.cap.writeDeny",
                )}
              </Button>
            </div>
          </div>

          <div class="flex flex-col gap-2">
            <span class="text-12-medium text-text-weak">{language.t("home.assistant.presets.linkedAssets")}</span>
            <Show
              when={props.directory}
              fallback={
                <p class="text-12-regular text-text-weak">{language.t("home.assistant.presets.linkDirectoryHint")}</p>
              }
            >
              <div class="flex flex-wrap items-center gap-2">
                <For each={["prompt", "skill", "mcp"] as const}>
                  {(kind) => (
                    <Button
                      type="button"
                      size="small"
                      variant={state.assetKind === kind ? "neutral" : "ghost"}
                      onClick={() => {
                        set("assetKind", kind)
                        set("assetSelection", "")
                      }}
                    >
                      {language.t(`home.work.kinds.${kind}`)}
                    </Button>
                  )}
                </For>
                <select
                  aria-label={language.t("home.assistant.presets.linkedAssets")}
                  class="rounded-md border border-border-base bg-surface-base px-2.5 py-1 text-12-regular text-text-base"
                  value={state.assetSelection}
                  onChange={(e) => set("assetSelection", e.currentTarget.value)}
                >
                  <option value="">--</option>
                  <For each={availableAssetsForKind()}>{(opt) => <option value={opt.key}>{opt.label}</option>}</For>
                </select>
                <Button
                  type="button"
                  size="small"
                  variant="outline"
                  disabled={!state.assetSelection}
                  onClick={attachSelectedAsset}
                >
                  {language.t("home.assistant.presets.addAsset")}
                </Button>
              </div>
            </Show>
            <Show
              when={state.form.linkedAssets.length > 0}
              fallback={
                <p class="text-12-regular text-text-weak">{language.t("home.assistant.presets.linkedEmpty")}</p>
              }
            >
              <ul class="flex flex-wrap gap-1.5">
                <For each={state.form.linkedAssets}>
                  {(asset, index) => (
                    <li class="inline-flex items-center gap-1.5 rounded-md border border-border-weak-base bg-surface-base px-2 py-1 text-12-regular">
                      <Badge>{asset.kind}</Badge>
                      <span>{asset.relativePath}</span>
                      <Button type="button" size="small" variant="ghost" onClick={() => removeLinkedAsset(index())}>
                        {language.t("home.assistant.presets.removeAsset")}
                      </Button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>

          <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              size="small"
              variant="ghost"
              disabled={state.saving}
              onClick={() => set("form", makeInitialForm(Boolean(props.directory)))}
            >
              {language.t("common.cancel")}
            </Button>
            <Show when={state.form.conflict}>
              <Button
                type="button"
                size="small"
                variant="warning"
                disabled={state.saving}
                onClick={() => void saveForm(true)}
              >
                {language.t("home.assistant.presets.overwrite")}
              </Button>
            </Show>
            <Button
              type="button"
              size="small"
              variant="submit"
              data-action="assistant-preset-save"
              disabled={
                state.saving ||
                !state.form.title.trim() ||
                !state.form.description.trim() ||
                !state.form.guidance.trim()
              }
              onClick={() => void saveForm(false)}
            >
              {language.t(state.saving ? "home.assistant.presets.saving" : "home.assistant.presets.save")}
            </Button>
          </div>
        </div>
      </Show>

      <Show when={state.status === "loading"}>
        <p role="status" class="text-12-regular text-text-weak">
          {language.t("home.assistant.presets.loading")}
        </p>
      </Show>

      <Show when={state.status === "ready" && state.presets.length === 0}>
        <p class="rounded-lg border border-border-weak-base bg-surface-base px-4 py-6 text-13-regular text-text-weak">
          {language.t("home.assistant.presets.empty")}
        </p>
      </Show>

      <Show when={state.presets.length > 0}>
        <div data-slot="assistant-preset-cards">
          <For each={state.presets}>
            {(preset) => {
              const origin = () => preset.origin ?? "builtin"
              const enabled = () => preset.enabled !== false
              const pinned = () => preset.pinned === true
              const deleteKey = () => `${origin()}:${preset.id}`
              return (
                <article
                  data-slot="assistant-preset-card"
                  data-preset-id={preset.id}
                  class={enabled() ? undefined : "opacity-65"}
                >
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="flex min-w-0 flex-col gap-0.5">
                      <h4 class="text-14-medium text-text-strong">{preset.title}</h4>
                      <span class="text-11-regular text-text-weak">{preset.id}</span>
                    </div>
                    <div class="flex shrink-0 flex-wrap items-center gap-1">
                      <Badge class="shrink-0 whitespace-nowrap">
                        {language.t(`home.assistant.presets.origin.${origin()}`)}
                      </Badge>
                      <Show when={pinned()}>
                        <Badge class="shrink-0 whitespace-nowrap">{language.t("home.work.badge.pinned")}</Badge>
                      </Show>
                      <Show when={!enabled()}>
                        <Badge class="shrink-0 whitespace-nowrap">{language.t("home.work.badge.disabled")}</Badge>
                      </Show>
                    </div>
                  </div>
                  <p class="text-12-regular text-text-base">{preset.description}</p>
                  <div class="flex flex-wrap gap-1 text-11-regular text-text-weak">
                    <Show when={preset.capabilities?.kb !== false}>
                      <Badge class="shrink-0 whitespace-nowrap">{language.t("home.assistant.presets.cap.kb")}</Badge>
                    </Show>
                    <Show when={preset.capabilities?.memory !== false}>
                      <Badge class="shrink-0 whitespace-nowrap">
                        {language.t("home.assistant.presets.cap.memory")}
                      </Badge>
                    </Show>
                    <Show when={preset.capabilities?.reminders !== false}>
                      <Badge class="shrink-0 whitespace-nowrap">
                        {language.t("home.assistant.presets.cap.reminders")}
                      </Badge>
                    </Show>
                    <Show when={preset.capabilities?.websearch !== false}>
                      <Badge class="shrink-0 whitespace-nowrap">
                        {language.t("home.assistant.presets.cap.websearch")}
                      </Badge>
                    </Show>
                    <Show when={(preset.linkedAssets?.length ?? 0) > 0}>
                      <Badge class="shrink-0 whitespace-nowrap">
                        {language.t("home.work.badge.linkedCount", { count: preset.linkedAssets?.length ?? 0 })}
                      </Badge>
                    </Show>
                  </div>
                  <Show when={state.confirmDeleteKey === deleteKey()}>
                    <div class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-base bg-surface-base px-2.5 py-2 text-12-regular">
                      <span>{language.t("home.assistant.presets.deleteConfirm", { id: preset.id })}</span>
                      <div class="flex items-center gap-1.5">
                        <Button type="button" size="small" variant="ghost" onClick={() => set("confirmDeleteKey", "")}>
                          {language.t("common.cancel")}
                        </Button>
                        <Button
                          type="button"
                          size="small"
                          variant="danger"
                          data-action="assistant-preset-confirm-delete"
                          disabled={state.busyID === preset.id}
                          onClick={() => void deletePreset(preset)}
                        >
                          {language.t("home.assistant.presets.confirmDelete")}
                        </Button>
                      </div>
                    </div>
                  </Show>
                  <div class="mt-auto flex flex-wrap items-center justify-between gap-1.5 pt-1">
                    <div class="flex flex-wrap items-center gap-1">
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        disabled={state.busyID === preset.id}
                        onClick={() => void togglePreference(preset, { pinned: !pinned() })}
                      >
                        {language.t(pinned() ? "home.assistant.presets.unpin" : "home.assistant.presets.pin")}
                      </Button>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        disabled={state.busyID === preset.id}
                        onClick={() => void togglePreference(preset, { enabled: !enabled() })}
                      >
                        {language.t(enabled() ? "home.assistant.presets.disable" : "home.assistant.presets.enable")}
                      </Button>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        onClick={() => openEditOrClone(preset, "create")}
                      >
                        {language.t("home.assistant.presets.clone")}
                      </Button>
                      <Show when={origin() !== "builtin"}>
                        <Button
                          type="button"
                          size="small"
                          variant="ghost"
                          onClick={() => openEditOrClone(preset, "edit")}
                        >
                          {language.t("home.assistant.presets.edit")}
                        </Button>
                        <Button
                          type="button"
                          size="small"
                          variant="ghost"
                          data-action="assistant-preset-delete"
                          onClick={() => set("confirmDeleteKey", deleteKey())}
                        >
                          {language.t("home.assistant.presets.delete")}
                        </Button>
                      </Show>
                    </div>
                    <Show when={props.onUsePreset && enabled() && props.canUse !== false}>
                      <Button
                        type="button"
                        size="small"
                        variant="contrast"
                        data-action="assistant-preset-use"
                        onClick={() => props.onUsePreset?.(preset)}
                      >
                        {language.t("home.assistant.presets.use")}
                      </Button>
                    </Show>
                  </div>
                </article>
              )
            }}
          </For>
        </div>
      </Show>
    </section>
  )
}
