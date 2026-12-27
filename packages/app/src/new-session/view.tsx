import { useDialog } from "@omnixa/ui/context/dialog"
import { Tooltip } from "@omnixa/ui/tooltip"
import { Icon } from "@omnixa/ui/icon"
import { Badge } from "@omnixa/ui/badge"
import { Button } from "@omnixa/ui/button"
import { IconButton } from "@omnixa/ui/icon-button"
import { Select } from "@omnixa/ui/select"
import { Collapsible } from "@omnixa/ui/collapsible"
import { ProductMode } from "@omnixa/schema/product-mode"
import { For, Show, createEffect, createMemo, createResource, createSignal, on } from "solid-js"
import { createStore } from "solid-js/store"
import { Schema } from "effect"
import createPresence from "solid-presence"
import { Composer } from "@/composer/composer"
import { ComposerDropzone } from "@/composer/dropzone"
import type { ComposerModel } from "@/composer/model"
import type { ComposerTarget } from "@omnixa/gui-extensions/sdk"
import type { AssistantPresetPreset, CompositionPlan } from "@omnixa/client/promise"
import { PromptGitStatus, PromptWorkspaceSelector } from "@/new-session/workspace/selector"
import {
  PromptProjectAddButton,
  PromptProjectSelector,
  type PromptProjectController,
} from "@/new-session/project/selector"
import {
  isWorkDraftWorkflowBound,
  type AssistantDraft,
  type WorkDraft,
  type WorkDraftLinkedAsset,
} from "@/shell/tabs/schema"
import { useLanguage } from "@/runtime/i18n/language"
import { ServerScope } from "@/runtime/server/scope"
import { useWorkspaceLocation } from "@/workspaces/location"
import { useProviders } from "@/providers/catalog/providers"
import { NEW_SESSION_CONTENT_WIDTH } from "@/new-session/layout"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { Persistence } from "@/runtime/persistence/schema"
import type { NewSessionWorkspaceController } from "./workspace/controller"
import { NewSessionWordmark } from "./wordmark"
import { useServerSDK } from "@/runtime/server/client"
import type { NewSessionAgentAdoption } from "./composer-adapter"
import { toSelection } from "@/providers/models/key"

const providerTipDismissalDuration = 30 * 24 * 60 * 60 * 1000

export const WorkspaceOnboardingSchema = Persistence.struct({
  used: Schema.Boolean,
})

export const ProviderTipSchema = Persistence.struct({
  dismissedAt: Schema.Finite,
})

export const WorkspaceTipSchema = ProviderTipSchema

export function NewSessionView(props: {
  composer: ComposerModel
  recovery?: { sessionID: string; confirmed: boolean; title?: string }
  target: ComposerTarget
  onAgentAdoption: (adoption: NewSessionAgentAdoption | undefined) => void
  pendingAgent?: { readonly relativePath: string; readonly revision: string }
  onPendingAgentClear?: () => void
  project: PromptProjectController
  workspace: NewSessionWorkspaceController
  mode: {
    current: () => ProductMode.GenericSessionMode | undefined
    select: (mode: ProductMode.GenericSessionMode) => void
  }
  work?: {
    draft: () => WorkDraft | undefined
    removeMount: (asset: WorkDraftLinkedAsset) => void
    clearMounts: () => void
  }
  assistant?: {
    draft: () => AssistantDraft | undefined
    select: (next: AssistantDraft | undefined) => void
  }
}) {
  const language = useLanguage()
  const serverSDK = useServerSDK()
  const modes = ProductMode.ID.literals.filter(ProductMode.isGenericSessionMode)
  const [agentState, setAgentState] = createStore<{
    path: string
    plan: CompositionPlan | undefined
    error: string
    loading: boolean
    adopted: boolean
  }>({ path: "", plan: undefined, error: "", loading: false, adopted: false })
  let agentPlanGeneration = 0

  const agentDirectory = createMemo(() => {
    const selected = props.workspace.selection.value()

    if (selected === "create") return undefined

    return selected === "main" ? props.workspace.project.root() : selected
  })
  const agentModel = createMemo(() => {
    const key = props.composer.model.selection.key()

    if (!key) return undefined

    return toSelection(key, props.composer.model.selection.variant.current())
  })
  const agentModelLabel = () => {
    const model = agentModel()

    if (!model) return ""

    return "type" in model
      ? language.t("newSession.agent.modelGroup") + " " + model.groupID
      : model.providerID + "/" + model.id
  }
  const agentAssetRequest = createMemo(() => {
    const directory = agentDirectory()

    if (props.recovery || props.mode.current() !== "coding" || !directory) return undefined

    return { directory, api: serverSDK.api }
  })
  // A disconnected server must not unmount the draft. Keep transport failures local to the picker.
  const [agentAssets] = createResource(agentAssetRequest, (request) =>
    request.api["agent-asset"].list({ directory: request.directory }).then(
      (result) => ({ request, status: "ready" as const, assets: result.assets }),
      () => ({ request, status: "failed" as const }),
    ),
  )
  const agentInventory = createMemo(() => {
    if (agentAssets.loading) return undefined

    const result = agentAssets()

    return result?.request === agentAssetRequest() ? result : undefined
  })
  const availableAgents = createMemo(() => {
    const inventory = agentInventory()

    return inventory?.status === "ready"
      ? inventory.assets.filter(
          (asset) => asset.disabled !== true && asset.hidden !== true && asset.mode !== "subagent",
        )
      : []
  })

  const assistantPresetRequest = createMemo(() => {
    if (props.mode.current() !== "assistant" || serverSDK.scope !== ServerScope.local) return undefined
    return { directory: agentDirectory(), api: serverSDK.api }
  })

  const [assistantPresetsResource] = createResource(assistantPresetRequest, (request) =>
    request.api["assistant-preset"].list(request.directory ? { directory: request.directory } : undefined).then(
      (result) => result.presets.filter((item) => item.enabled !== false),
      () => [] as AssistantPresetPreset[],
    ),
  )

  const availableAssistantPresets = createMemo(() => assistantPresetsResource() ?? [])

  const DEFAULT_ASSISTANT_OPTION = "__default__"

  const assistantSelectOptions = createMemo(() => {
    const ids = availableAssistantPresets().map((preset) => preset.id)
    const selectedID = props.assistant?.draft()?.presetID
    const merged = selectedID && !ids.includes(selectedID) ? [selectedID, ...ids] : ids
    return [DEFAULT_ASSISTANT_OPTION, ...merged]
  })

  const clearAgentPreview = () => {
    agentPlanGeneration += 1
    setAgentState({ plan: undefined, error: "", loading: false, adopted: false })
  }

  const agentContextKey = createMemo(() => JSON.stringify([props.mode.current(), agentDirectory(), agentModel()]))

  createEffect(
    on(
      agentContextKey,
      (current, previous) => {
        if (previous === undefined || current === previous) return
        clearAgentPreview()
        setAgentState("path", "")
        props.onAgentAdoption(undefined)
      },
      { defer: true },
    ),
  )

  createEffect(
    on(
      () => [props.pendingAgent, agentInventory()] as const,
      ([pending, inventory]) => {
        if (!pending || props.mode.current() !== "coding") return
        props.onAgentAdoption({ status: "pending" })
        if (inventory?.status !== "ready") return
        const asset = availableAgents().find(
          (asset) => asset.relativePath === pending.relativePath && asset.revision === pending.revision,
        )
        clearAgentPreview()
        setAgentState({
          path: asset?.relativePath ?? "",
          error: asset ? "" : language.t("newSession.agent.handoffChanged"),
        })
      },
    ),
  )

  const previewAgent = async () => {
    const asset = availableAgents().find((item) => item.relativePath === agentState.path)
    const directory = agentDirectory()
    const model = agentModel()

    if (!asset || !directory || !model) return

    clearAgentPreview()
    const generation = ++agentPlanGeneration
    const root = {
      source: "asset" as const,
      kind: "agent" as const,
      id: asset.name,
      relativePath: asset.relativePath,
      revision: asset.revision,
    }
    setAgentState("loading", true)
    props.onAgentAdoption({ status: "pending" })

    try {
      const plan = await serverSDK.api.session.planAgent({ location: { directory }, root, model })

      if (
        generation !== agentPlanGeneration ||
        agentDirectory() !== directory ||
        JSON.stringify(agentModel()) !== JSON.stringify(model)
      )
        return

      setAgentState("plan", plan)
    } catch {
      if (generation === agentPlanGeneration) setAgentState("error", language.t("newSession.agent.previewFailed"))
    } finally {
      if (generation === agentPlanGeneration) setAgentState("loading", false)
    }
  }

  const adoptAgent = () => {
    const plan = agentState.plan
    const directory = agentDirectory()
    const model = agentModel()

    if (
      !plan?.valid ||
      !plan.adoption ||
      plan.input.source !== "temporary" ||
      plan.input.root?.source !== "asset" ||
      !directory ||
      !model
    )
      return

    props.onAgentAdoption({
      status: "adopted",
      input: {
        root: plan.input.root,
        expectedPlanDigest: plan.digest,
        adoption: plan.adoption,
      },
      directory,
      model,
    })
    setAgentState("adopted", true)
  }

  const [onboarding, setOnboarding, , onboardingReady] = persisted(
    Persist.global("workspace-onboarding"),
    WorkspaceOnboardingSchema,
    { used: false },
  )

  const select = (value: string) => {
    props.workspace.selection.set(value)

    if (value !== "main") setOnboarding("used", true)
  }

  return (
    <div class="@container relative flex flex-col min-h-0 h-full flex-1">
      <div
        data-component="new-session"
        class="relative flex-1 min-h-0 overflow-hidden rounded-[10px] bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]"
      >
        <ComposerDropzone
          active={props.composer.state.drag === "active"}
          input={props.composer.model.selection.current()?.capabilities.input}
        />
        <div class="absolute inset-x-0 top-[25.375%] bottom-0 flex justify-center overflow-y-auto px-6">
          <div class={NEW_SESSION_CONTENT_WIDTH}>
            <Show
              when={!props.recovery}
              fallback={
                <div class="flex flex-col gap-2 text-[13px] leading-text-compact text-v2-text-text-base">
                  <p>
                    {language.t("session.queue.recoveryTarget", {
                      session: props.recovery?.title ?? props.recovery?.sessionID ?? "",
                    })}
                  </p>
                  <Show when={!props.recovery?.confirmed}>
                    <p class="text-v2-text-text-muted">{language.t("session.queue.recoveryPending")}</p>
                  </Show>
                </div>
              }
            >
              <NewSessionWordmark />
            </Show>
            <div class="mt-8 flex flex-col gap-8">
              <Show when={!props.recovery && props.mode.current() === "work" && props.work?.draft()}>
                {(draft) => (
                  <WorkDraftContractPreview
                    draft={draft()}
                    onRemoveMount={(asset) => props.work?.removeMount(asset)}
                    onClearMounts={() => props.work?.clearMounts()}
                  />
                )}
              </Show>
              <Composer model={props.composer} target={props.target} />
              <Show when={!props.recovery && props.project.empty()}>
                <PromptProjectAddButton controller={props.project} />
              </Show>
              <Show when={!props.recovery}>
                <div class="flex flex-col gap-2">
                  <div class="flex min-h-7 min-w-0 flex-row flex-wrap items-center justify-center gap-0 text-v2-text-text-faint">
                    <Select
                      aria-label={language.t("newSession.mode.label")}
                      placeholder={language.t("newSession.mode.placeholder")}
                      options={modes}
                      current={props.mode.current()}
                      label={(mode) => language.t(`newSession.mode.${mode}`)}
                      invalid={!props.mode.current()}
                      placement="bottom"
                      onSelect={(mode) => {
                        if (!mode) return
                        props.mode.select(mode)
                      }}
                    />
                    <Show when={props.project.selected()}>
                      <PromptProjectSelector controller={props.project} placement="bottom" />
                      <Show
                        when={
                          props.mode.current() !== "work" ||
                          (props.workspace.bar.visible() && props.workspace.selection.value() !== "main")
                        }
                      >
                        <Show
                          when={props.workspace.bar.visible()}
                          fallback={
                            <PromptGitStatus
                              branch={props.workspace.bar.branch()}
                              noGit={!props.workspace.project.git()}
                              class="ms-1"
                            />
                          }
                        >
                          <PromptWorkspaceSelector
                            value={props.workspace.selection.value()}
                            projectRoot={props.workspace.project.root()}
                            workspaces={props.workspace.project.workspaces()}
                            branches={props.workspace.project.branches()}
                            branch={props.workspace.bar.branch()}
                            onboarding={onboardingReady() && !onboarding.used}
                            onChange={select}
                            onCreate={props.workspace.selection.create}
                            onSearch={props.workspace.project.searchBranches}
                            onDone={props.composer.restoreFocus}
                            onViewAll={props.workspace.project.openAll}
                          />
                        </Show>
                      </Show>
                    </Show>
                    <Show
                      when={
                        props.mode.current() === "assistant" && serverSDK.scope === ServerScope.local && props.assistant
                      }
                    >
                      <Select
                        aria-label={language.t("newSession.assistant.label")}
                        options={assistantSelectOptions()}
                        current={props.assistant?.draft()?.presetID ?? DEFAULT_ASSISTANT_OPTION}
                        label={(id) => {
                          if (id === DEFAULT_ASSISTANT_OPTION) return language.t("newSession.assistant.default")
                          const match = availableAssistantPresets().find((item) => item.id === id)
                          if (match) return match.title
                          return props.assistant?.draft()?.presetID === id ? props.assistant.draft()!.presetTitle : id
                        }}
                        placement="bottom"
                        onSelect={(id) => {
                          if (!id || id === DEFAULT_ASSISTANT_OPTION) {
                            props.assistant?.select(undefined)
                            return
                          }
                          const match = availableAssistantPresets().find((item) => item.id === id)
                          if (!match) return
                          props.assistant?.select({
                            presetID: match.id,
                            presetRevision: match.revision,
                            presetTitle: match.title,
                            recommendedAgent: match.recommendedAgent,
                          })
                        }}
                      />
                    </Show>
                  </div>
                  <Show when={props.mode.current()}>
                    {(mode) => (
                      <p class="mx-auto max-w-[520px] text-center text-[13px] leading-5 text-v2-text-text-muted">
                        {language.t(`newSession.modeHint.${mode()}`)}
                      </p>
                    )}
                  </Show>
                  <Show when={props.mode.current() === "coding"}>
                    <section
                      data-component="coding-agent-adoption"
                      aria-label={language.t("newSession.agent.section")}
                      class="mx-auto flex w-full max-w-[520px] flex-col gap-2 rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 p-3 text-[12px] leading-text-compact"
                    >
                      <p class="font-medium text-v2-text-text-base">{language.t("newSession.agent.title")}</p>
                      <div class="flex flex-wrap items-center gap-2">
                        <Select
                          aria-label={language.t("newSession.agent.selectLabel")}
                          placeholder={language.t("newSession.agent.selectPlaceholder")}
                          options={availableAgents().map((asset) => asset.relativePath)}
                          current={agentState.path || undefined}
                          label={(path) => availableAgents().find((asset) => asset.relativePath === path)?.name ?? path}
                          invalid={Boolean(agentState.error)}
                          placement="bottom"
                          onSelect={(path) => {
                            props.onPendingAgentClear?.()
                            clearAgentPreview()
                            setAgentState("path", path ?? "")
                            props.onAgentAdoption(path ? { status: "pending" } : undefined)
                          }}
                        />
                        <Button
                          type="button"
                          size="small"
                          variant="outline"
                          disabled={
                            !agentState.path ||
                            !agentModel() ||
                            agentInventory()?.status !== "ready" ||
                            agentState.loading
                          }
                          onClick={() => void previewAgent()}
                        >
                          {language.t(agentState.loading ? "newSession.agent.previewing" : "newSession.agent.preview")}
                        </Button>
                        <Show when={agentState.adopted || props.pendingAgent}>
                          <Button
                            type="button"
                            size="small"
                            variant="ghost"
                            onClick={() => {
                              props.onPendingAgentClear?.()
                              clearAgentPreview()
                              setAgentState("path", "")
                              props.onAgentAdoption(undefined)
                            }}
                          >
                            {language.t("newSession.agent.remove")}
                          </Button>
                        </Show>
                      </div>
                      <Show when={agentAssets.loading}>
                        <p>{language.t("newSession.agent.loading")}</p>
                      </Show>
                      <Show when={agentInventory()?.status === "failed"}>
                        <p role="alert">{language.t("newSession.agent.listFailed")}</p>
                      </Show>
                      <Show when={agentInventory()?.status === "ready" && availableAgents().length === 0}>
                        <p>{language.t("newSession.agent.empty")}</p>
                      </Show>
                      <Show when={!agentDirectory()}>
                        <p>{language.t("newSession.agent.locationRequired")}</p>
                      </Show>
                      <Show when={agentState.error}>
                        <p role="alert">{agentState.error}</p>
                      </Show>
                      <Show when={agentState.plan} keyed>
                        {(plan) => {
                          const asset = availableAgents().find((item) => item.relativePath === agentState.path)

                          return (
                            <div class="flex flex-col gap-1 rounded border border-v2-border-border-base p-2">
                              <p>{language.t("newSession.agent.previewDetails")}</p>
                              <p class="text-v2-text-text-muted">
                                {asset?.name} · {asset?.relativePath}
                              </p>
                              <p class="text-v2-text-text-muted">
                                {language.t("newSession.agent.target", { directory: agentDirectory() ?? "" })} ·{" "}
                                {language.t("newSession.agent.model", { model: agentModelLabel() })}
                              </p>
                              <Collapsible variant="ghost">
                                <Collapsible.Trigger type="button">
                                  <Collapsible.Arrow />
                                  <span>{language.t("newSession.agent.versionDetails")}</span>
                                </Collapsible.Trigger>
                                <Collapsible.Content class="min-w-0 break-all pb-2 text-v2-text-text-muted">
                                  <p>{language.t("newSession.agent.revision", { revision: asset?.revision ?? "" })}</p>
                                  <p>{language.t("newSession.agent.planDigest", { digest: plan.digest })}</p>
                                  <Show when={plan.executionDigest}>
                                    {(digest) => (
                                      <p>{language.t("newSession.agent.execution", { digest: digest() })}</p>
                                    )}
                                  </Show>
                                </Collapsible.Content>
                              </Collapsible>
                              <Show when={plan.orchestrator?.system}>
                                {(system) => (
                                  <pre class="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-v2-background-bg-base p-2">
                                    {system()}
                                  </pre>
                                )}
                              </Show>
                              <Show when={!plan.valid}>
                                <For each={plan.diagnostics}>
                                  {(diagnostic) => <p role="alert">{diagnostic.message}</p>}
                                </For>
                              </Show>
                              <Show when={plan.valid && !plan.adoption}>
                                <p role="alert">{language.t("newSession.agent.confirmationUnavailable")}</p>
                              </Show>
                              <Show when={plan.valid && plan.adoption}>
                                <Button
                                  type="button"
                                  size="small"
                                  variant="contrast"
                                  disabled={agentState.adopted}
                                  onClick={adoptAgent}
                                >
                                  {language.t(
                                    agentState.adopted ? "newSession.agent.adopted" : "newSession.agent.confirm",
                                  )}
                                </Button>
                              </Show>
                            </div>
                          )
                        }}
                      </Show>
                    </section>
                  </Show>
                  <Show when={!props.mode.current()}>
                    <p role="alert" class="text-center text-[13px] leading-text-compact text-v2-state-fg-danger">
                      {language.t("newSession.mode.unsupported")}
                    </p>
                  </Show>
                </div>
              </Show>
            </div>
            <Show when={!props.recovery}>
              <NewSessionTips
                selection={props.composer.model.selection}
                onDone={props.composer.restoreFocus}
                workspaceEligible={
                  props.mode.current() !== "work" &&
                  !!props.project.selected() &&
                  props.workspace.bar.visible() &&
                  props.workspace.selection.value() !== "create" &&
                  props.workspace.project.managed() === 0
                }
                onWorkspace={() => select("create")}
              />
            </Show>
          </div>
        </div>
      </div>
    </div>
  )
}

function WorkDraftContractPreview(props: {
  draft: WorkDraft
  onRemoveMount: (asset: WorkDraftLinkedAsset) => void
  onClearMounts: () => void
}) {
  const language = useLanguage()
  const workflowBound = createMemo(() => isWorkDraftWorkflowBound(props.draft))
  const sourceTitle = () => {
    if (props.draft.source === "preset")
      return language.t("newSession.work.source.preset", {
        title: props.draft.presetTitle ?? props.draft.presetID ?? "",
      })
    if (props.draft.source === "workflow")
      return language.t("newSession.work.source.workflow", {
        title: props.draft.workflowID ?? props.draft.workflowRelativePath ?? "",
      })
    return language.t("newSession.work.source.adHoc")
  }
  const artifact = () => props.draft.output?.artifact
  const outputPath = () => {
    const value = artifact()
    return value ? (value.relativeDir ? `${value.relativeDir}/${value.filename}` : value.filename) : undefined
  }
  const isPrimaryWorkflow = (asset: WorkDraftLinkedAsset) =>
    props.draft.source === "workflow" &&
    asset.kind === "workflow" &&
    asset.relativePath === props.draft.workflowRelativePath

  return (
    <section
      data-component="work-draft-contract-preview"
      aria-label={language.t("newSession.work.previewLabel")}
      class="flex flex-col gap-2 rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 p-3 text-start text-[12px] leading-4"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <strong class="text-[13px] font-medium text-v2-text-text-base">{sourceTitle()}</strong>
        <div class="flex flex-wrap items-center gap-1.5">
          <Badge>{language.t("newSession.work.previewOnly")}</Badge>
          <Badge>
            {language.t(
              props.draft.requireReview ? "newSession.work.reviewRequired" : "newSession.work.reviewOptional",
            )}
          </Badge>
          <Show
            when={workflowBound()}
            fallback={
              <Badge>
                {language.t("newSession.work.agentRecommended", {
                  agent: props.draft.recommendedAgent ?? "work-orchestrator",
                })}
              </Badge>
            }
          >
            <Badge>{language.t("newSession.work.agentLocked")}</Badge>
          </Show>
        </div>
      </div>
      <Show when={outputPath()}>
        {(value) => (
          <p class="text-v2-text-text-muted">
            {language.t("newSession.work.outputPath", { path: "" })}
            <bdi dir="ltr">{value()}</bdi>
          </p>
        )}
      </Show>
      <Show when={(props.draft.linkedAssets?.length ?? 0) > 0}>
        <div class="flex flex-wrap items-center gap-1.5">
          <For each={props.draft.linkedAssets ?? []}>
            {(asset) => (
              <span class="inline-flex max-w-full items-center gap-1.5 rounded border border-v2-border-border-base bg-v2-background-bg-base px-2 py-0.5 text-[12px]">
                <span>{language.t(`home.work.kinds.${asset.kind}`)}</span>
                <bdi dir="ltr">{asset.relativePath}</bdi>
                <Show when={!isPrimaryWorkflow(asset)}>
                  <button
                    type="button"
                    aria-label={language.t("newSession.work.removeMount", { path: asset.relativePath })}
                    onClick={() => props.onRemoveMount(asset)}
                  >
                    ×
                  </button>
                </Show>
              </span>
            )}
          </For>
          <Show when={(props.draft.linkedAssets ?? []).some((asset) => !isPrimaryWorkflow(asset))}>
            <Button type="button" size="small" variant="ghost" onClick={() => props.onClearMounts()}>
              {language.t("newSession.work.clearMounts")}
            </Button>
          </Show>
        </div>
      </Show>
    </section>
  )
}

function NewSessionTips(props: {
  selection: ComposerModel["model"]["selection"]
  onDone: () => void
  workspaceEligible: boolean
  onWorkspace: () => void
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const sdk = useWorkspaceLocation()
  const providers = useProviders(() => sdk().directory)

  const [providerState, setProviderState, , providerReady] = persisted(
    Persist.global("new-session.provider-tip"),
    ProviderTipSchema,
    { dismissedAt: 0 },
  )

  const [workspaceState, setWorkspaceState, , workspaceReady] = persisted(
    Persist.global("new-session.workspace-tip"),
    WorkspaceTipSchema,
    { dismissedAt: 0 },
  )

  const workspaceVisible = createMemo(
    () =>
      props.workspaceEligible &&
      workspaceReady() &&
      Date.now() - workspaceState.dismissedAt >= providerTipDismissalDuration,
  )

  const providerVisible = createMemo(
    () =>
      providerReady() &&
      providers.anyConnection() === false &&
      Date.now() - providerState.dismissedAt >= providerTipDismissalDuration,
  )

  const tip = createMemo<"workspace" | "provider" | undefined>(() => {
    if (providerVisible()) return "provider"

    if (workspaceVisible()) return "workspace"
  })

  const displayed = createMemo<"workspace" | "provider" | undefined>((previous) => tip() ?? previous)
  const [ref, setRef] = createSignal<HTMLDivElement>()

  const presence = createPresence({
    show: () => tip() !== undefined,
    element: () => ref() ?? null,
  })

  const open = () => {
    const current = tip()

    if (!current) return

    if (current === "workspace") {
      setWorkspaceState("dismissedAt", Date.now())
      props.onWorkspace()

      return
    }

    void import("@/providers/connect/dialog").then(({ DialogConnectProvider }) => {
      void dialog.show(() => (
        <DialogConnectProvider directory={sdk().directory} selection={props.selection} onDone={props.onDone} />
      ))
    })
  }

  const dismiss = () => {
    const current = tip()

    if (!current) return

    if (current === "workspace") {
      setWorkspaceState("dismissedAt", Date.now())

      return
    }

    setProviderState("dismissedAt", Date.now())
  }

  return (
    <Show when={presence.present()}>
      <div class="pointer-events-none flex justify-center px-10 pt-8 pb-4">
        <div
          ref={setRef}
          data-component="new-session-tip"
          data-visible={tip() !== undefined}
          class="group/new-session-tip pointer-events-auto relative flex h-6 max-w-full items-center transition-[opacity,transform] duration-[250ms] ease-[cubic-bezier(0.215,0.61,0.355,1)] motion-reduce:transition-none"
          classList={{ "data-[visible=false]:animate-out fade-out slide-out-to-bottom-4": true }}
        >
          <Button type="button" variant="ghost" size="small" class="h-6 min-w-0 text-text-weak" onClick={open}>
            <span class="truncate">
              {language.t(displayed() === "workspace" ? "home.workspaceTip" : "home.providerTip")}
            </span>
            <span class="flex size-6 shrink-0 items-center justify-center" aria-hidden="true">
              <Icon name="chevron-down" size="small" class="-rotate-90" />
            </span>
          </Button>
          <Tooltip
            class="hover-reveal absolute left-full top-0 flex h-6 w-7 items-center justify-end delay-0 duration-0 group-hover/new-session-tip:delay-[250ms] group-hover/new-session-tip:duration-150 group-hover/new-session-tip:opacity-100 focus-within:delay-0 focus-within:duration-0 focus-within:opacity-100"
            placement="top"
            openDelay={1000}
            value={language.t("common.dismiss")}
          >
            <IconButton
              type="button"
              variant="ghost"
              size="small"
              aria-label={language.t("common.dismiss")}
              onClick={dismiss}
              icon={<Icon name="xmark-small" />}
            />
          </Tooltip>
        </div>
      </div>
    </Show>
  )
}
