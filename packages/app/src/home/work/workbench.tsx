import type {
  AgentAssetInvalidEntry,
  AgentAssetSummary,
  AssetPlacementScope,
  AssetPlacementTarget,
  CommandAssetSummary,
  CustomProfileInvalidEntry,
  CustomProfileSummary,
  MCPAssetSummary,
  PromptAssetSummary,
  SkillAssetSummary,
  WorkflowAssetInfo,
  WorkflowAssetInvalidEntry,
  WorkflowAssetSummary,
  WorkPresetCategory,
  WorkPresetInvalidEntry,
  WorkPresetOutputType,
  WorkPresetPreset,
  WorkPresetRecommendedAgent,
} from "@omnixa/client/promise"
import { StepDef, validateGraph } from "@omnixa/schema/workflow-asset"
import { Badge } from "@omnixa/ui/badge"
import { Button } from "@omnixa/ui/button"
import { createEffect, createMemo, For, onCleanup, Show, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { useWorkspaceView } from "@/runtime/extension/render"
import { ServerConnection } from "@/runtime/server/registry"
import { errorMessage } from "@/shell/layout/helpers"
import { type WorkDraft, type WorkDraftLinkedAsset } from "@/shell/tabs/schema"
import { useTabs } from "@/shell/tabs/tabs"
import type { HomeController } from "../model"
import "./workbench.css"

type WorkTab = "launch" | "manage"

type WorkFilter = "pinned" | "all" | WorkPresetCategory | "workflows" | "custom"

type MountableKind = "prompt" | "skill" | "command" | "workflow" | "agent" | "mcp"

type ScopedInventoryItem = {
  kind: MountableKind
  name: string
  description: string
  relativePath: string
  revision: string
  target?: AssetPlacementTarget
}

type QuestionDraft = {
  key: string
  prompt: string
  required: boolean
  optionsText: string
}

type PlaybookFormState = {
  mode: "create" | "edit"
  scope: AssetPlacementScope
  relativePath: string
  baseRevision: string | undefined
  id: string
  title: string
  category: WorkPresetCategory
  description: string
  guided: boolean
  recommendedAgent: WorkPresetRecommendedAgent
  requireReview: boolean
  outputType: WorkPresetOutputType
  artifactTitle: string
  artifactFilename: string
  artifactRelativeDir: string
  questions: QuestionDraft[]
  guidance: string
  linkedAssets: WorkDraftLinkedAsset[]
}

type WorkOwner = {
  connection: ReturnType<HomeController["server"]["focused"]>
  server: ServerConnection.Key | undefined
  context: ReturnType<HomeController["server"]["focusedContext"]>
  client: NonNullable<ReturnType<HomeController["server"]["focusedContext"]>>["sdk"]["api"] | undefined
  status: string | undefined
  attempt: number | undefined
  directory: string | undefined
}

const WORK_TABS: readonly WorkTab[] = ["launch", "manage"]

const WORK_FILTERS: readonly WorkFilter[] = [
  "pinned",
  "all",
  "it-development",
  "video-creation",
  "academic",
  "general-office",
  "workflows",
  "custom",
]

const MOUNTABLE_KINDS: readonly MountableKind[] = ["prompt", "skill", "command", "workflow", "agent", "mcp"]

const CATEGORIES: readonly WorkPresetCategory[] = ["it-development", "video-creation", "academic", "general-office"]

const SCOPES: readonly AssetPlacementScope[] = ["location", "project", "global"]

const OUTPUT_TYPES: readonly WorkPresetOutputType[] = ["markdown", "table", "mixed"]

const RECOMMENDED_AGENTS: readonly WorkPresetRecommendedAgent[] = ["work-orchestrator", "meta"]

const MAX_QUESTIONS = 5

function pickOption<T extends string>(options: readonly T[], value: string): T | undefined {
  return options.find((item) => item === value)
}

function InventoryOptions(props: { items: readonly ScopedInventoryItem[] }) {
  return (
    <For each={props.items}>
      {(item) => (
        <option value={item.relativePath}>
          {item.name} ({item.relativePath})
        </option>
      )}
    </For>
  )
}

function emptyForm(): PlaybookFormState {
  return {
    mode: "create",
    scope: "location",
    relativePath: "",
    baseRevision: undefined,
    id: "",
    title: "",
    category: "it-development",
    description: "",
    guided: true,
    recommendedAgent: "work-orchestrator",
    requireReview: false,
    outputType: "markdown",
    artifactTitle: "",
    artifactFilename: "",
    artifactRelativeDir: "",
    questions: [],
    guidance: "",
    linkedAssets: [],
  }
}

function assetKey(ref: Pick<WorkDraftLinkedAsset, "kind" | "relativePath"> & { target?: AssetPlacementTarget }) {
  return `${ref.kind}:${ref.target?.scope ?? "location"}:${ref.relativePath}`
}

function mergeLinkedAssets(
  base: readonly WorkDraftLinkedAsset[],
  extra: readonly WorkDraftLinkedAsset[],
): WorkDraftLinkedAsset[] {
  const seen = new Set<string>()
  const result: WorkDraftLinkedAsset[] = []

  for (const item of [...base, ...extra]) {
    const key = assetKey(item)

    if (seen.has(key)) continue
    seen.add(key)
    result.push(item)
  }

  return result
}

function toAssetRef(item: ScopedInventoryItem): WorkDraftLinkedAsset {
  if (item.kind === "prompt" || item.kind === "skill" || item.kind === "command") {
    return item.target
      ? { kind: item.kind, relativePath: item.relativePath, revision: item.revision, target: item.target }
      : { kind: item.kind, relativePath: item.relativePath, revision: item.revision }
  }

  return { kind: item.kind, relativePath: item.relativePath, revision: item.revision }
}

function matchesAgentPath(candidate: string, stepAgent: string) {
  if (candidate === stepAgent) return true
  const withoutExt = candidate.replace(/\.md$/i, "")

  if (withoutExt === stepAgent) return true

  return withoutExt.split("/").at(-1) === stepAgent
}

function diagnoseWorkflow(input: {
  detail: WorkflowAssetInfo | undefined
  detailError: string | undefined
  agents: readonly AgentAssetSummary[]
  agentInvalid: readonly AgentAssetInvalidEntry[]
  runtimeAgents: readonly { name: string }[]
}) {
  if (input.detailError) {
    return { healthy: false, loadFailed: true, missingPaths: [] as string[], stepsCount: 0 }
  }

  if (!input.detail) {
    return { healthy: false, loadFailed: false, missingPaths: [] as string[], stepsCount: 0 }
  }

  const graph = validateGraph(
    input.detail.steps.map(
      (step) =>
        new StepDef({
          id: step.id,
          name: step.name,
          agent: step.agent,
          next: step.next ?? undefined,
          branches: step.branches ?? undefined,
          parallel: step.parallel ?? undefined,
          failurePolicy: step.failurePolicy ?? undefined,
          maxAttempts: step.maxAttempts ?? undefined,
          timeoutSeconds: step.timeoutSeconds ?? undefined,
        }),
    ),
  )
  const missing: string[] = []

  for (const step of input.detail.steps) {
    const invalidMatch = input.agentInvalid.find((entry) => matchesAgentPath(entry.relativePath, step.agent))

    if (invalidMatch) {
      if (!missing.includes(invalidMatch.relativePath)) missing.push(invalidMatch.relativePath)
      continue
    }

    const assetMatch = input.agents.find(
      (asset) => (asset.name === step.agent || matchesAgentPath(asset.relativePath, step.agent)) && !!asset.revision,
    )

    if (assetMatch) continue

    const runtimeMatch = input.runtimeAgents.some((agent) => agent.name === step.agent)

    if (runtimeMatch) continue

    if (!missing.includes(step.agent)) missing.push(step.agent)
  }

  return {
    healthy: graph.valid && missing.length === 0,
    loadFailed: false,
    missingPaths: missing,
    stepsCount: input.detail.steps.length,
  }
}

export function WorkWorkbench(props: { home: HomeController }) {
  const owner = createMemo<WorkOwner | undefined>(
    () => {
      const connection = props.home.server.focused()
      const server = connection ? ServerConnection.key(connection) : undefined
      const context = props.home.server.focusedContext()
      const selection = props.home.selection.value()
      const selected = props.home.project.selected()

      return {
        connection,
        server,
        context,
        client: context?.sdk.api,
        status: context?.sdk.connection.status(),
        attempt: context?.sdk.connection.attempt(),
        directory:
          server && selection.server === server && selected ? (selection.directory ?? selected.worktree) : undefined,
      }
    },
    undefined,
    {
      equals: (previous, next) =>
        previous?.server === next?.server &&
        previous?.context === next?.context &&
        previous?.client === next?.client &&
        previous?.status === next?.status &&
        previous?.attempt === next?.attempt &&
        previous?.directory === next?.directory,
    },
  )

  return (
    <Show when={owner()} keyed>
      {(selected) => <WorkWorkbenchContent home={props.home} owner={selected} current={() => owner() === selected} />}
    </Show>
  )
}

function WorkWorkbenchContent(props: { home: HomeController; owner: WorkOwner; current: () => boolean }) {
  const language = useLanguage()
  const tabs = useTabs()
  const promptAssets = useWorkspaceView("prompt-assets")
  const skillAssets = useWorkspaceView("skill-assets")

  const lifetime = {
    active: true,
    loadGeneration: 0,
    mutateGeneration: 0,
    loadAbort: new AbortController(),
    mutateAbort: new AbortController(),
  }

  const [state, setState] = createStore<{
    tab: WorkTab
    filter: WorkFilter
    search: string
    loading: boolean
    error: string
    presets: WorkPresetPreset[]
    invalidPresets: WorkPresetInvalidEntry[]
    workflows: WorkflowAssetSummary[]
    workflowInvalid: WorkflowAssetInvalidEntry[]
    workflowDetails: Record<string, WorkflowAssetInfo | undefined>
    workflowDetailErrors: Record<string, string | undefined>
    agents: AgentAssetSummary[]
    agentInvalid: AgentAssetInvalidEntry[]
    profiles: CustomProfileSummary[]
    profileInvalid: CustomProfileInvalidEntry[]
    prompts: PromptAssetSummary[]
    skills: SkillAssetSummary[]
    commands: CommandAssetSummary[]
    mcps: MCPAssetSummary[]
    mountKind: MountableKind
    mountSelection: string
    tempMounts: WorkDraftLinkedAsset[]
    manageKind: MountableKind
    manageAssetSelection: string
    form: PlaybookFormState
    saving: boolean
    mutatingId: string
    manageError: string
    manageNotice: string
  }>({
    tab: "launch",
    filter: "all",
    search: "",
    loading: false,
    error: "",
    presets: [],
    invalidPresets: [],
    workflows: [],
    workflowInvalid: [],
    workflowDetails: {},
    workflowDetailErrors: {},
    agents: [],
    agentInvalid: [],
    profiles: [],
    profileInvalid: [],
    prompts: [],
    skills: [],
    commands: [],
    mcps: [],
    mountKind: "prompt",
    mountSelection: "",
    tempMounts: [],
    manageKind: "prompt",
    manageAssetSelection: "",
    form: emptyForm(),
    saving: false,
    mutatingId: "",
    manageError: "",
    manageNotice: "",
  })

  const isCurrentLoad = (generation: number, signal: AbortSignal) =>
    lifetime.active && props.current() && generation === lifetime.loadGeneration && !signal.aborted
  const assetAvailable = (kind: MountableKind) =>
    kind === "prompt" ? promptAssets.available() : kind === "skill" ? skillAssets.available() : true
  const mountableKinds = () => MOUNTABLE_KINDS.filter((kind) => assetAvailable(kind))

  const isCurrentMutate = (generation: number, signal: AbortSignal) =>
    lifetime.active && props.current() && generation === lifetime.mutateGeneration && !signal.aborted

  const cancelPending = () => {
    lifetime.loadGeneration += 1
    lifetime.mutateGeneration += 1
    lifetime.loadAbort.abort()
    lifetime.loadAbort = new AbortController()
    lifetime.mutateAbort.abort()
    lifetime.mutateAbort = new AbortController()
  }

  onCleanup(() => {
    lifetime.active = false
    cancelPending()
  })

  async function loadAll() {
    const context = props.owner.context
    const client = props.owner.client
    const directory = props.owner.directory

    if (!props.current() || !context || !client || !directory || props.owner.status !== "connected") return
    const promptIdentity = promptAssets.identity()
    const skillIdentity = skillAssets.identity()

    lifetime.loadAbort.abort()
    const controller = new AbortController()
    lifetime.loadAbort = controller
    const generation = ++lifetime.loadGeneration

    setState({ loading: true, error: "" })

    try {
      const [
        presetResult,
        workflowResult,
        agentResult,
        profileResult,
        promptResult,
        skillResult,
        commandResult,
        mcpResult,
      ] = await Promise.all([
        client["work-preset"].list({ directory }, { signal: controller.signal }),
        client["workflow-asset"].list({ directory }, { signal: controller.signal }),
        client["agent-asset"].list({ directory }, { signal: controller.signal }),
        client["custom-profile"].list({ directory }, { signal: controller.signal }),
        promptAssets.available()
          ? client["prompt-asset"].list({ directory }, { signal: controller.signal })
          : Promise.resolve({ assets: [] as PromptAssetSummary[] }),
        skillAssets.available()
          ? client["skill-asset"].list({ directory }, { signal: controller.signal })
          : Promise.resolve({ assets: [] as SkillAssetSummary[] }),
        client["command-asset"].list({ directory }, { signal: controller.signal }),
        client["mcp-asset"].list({ directory }, { signal: controller.signal }),
      ])

      void context.data.location.agent.sync({ directory }).catch(() => undefined)

      if (
        !isCurrentLoad(generation, controller.signal) ||
        promptAssets.identity() !== promptIdentity ||
        skillAssets.identity() !== skillIdentity
      )
        return

      const detailEntries = await Promise.allSettled(
        workflowResult.assets.map((wf) =>
          client["workflow-asset"]
            .content({ directory, path: wf.relativePath }, { signal: controller.signal })
            .then((info) => ({ path: wf.relativePath, info })),
        ),
      )

      if (!isCurrentLoad(generation, controller.signal)) return

      const workflowDetails: Record<string, WorkflowAssetInfo | undefined> = {}
      const workflowDetailErrors: Record<string, string | undefined> = {}

      detailEntries.forEach((entry, index) => {
        const summary = workflowResult.assets[index]

        if (!summary) return

        if (entry.status === "fulfilled") {
          workflowDetails[summary.relativePath] = entry.value.info

          return
        }

        workflowDetailErrors[summary.relativePath] = errorMessage(
          entry.reason,
          language.t("home.work.workflow.loadFailed"),
        )
      })

      setState({
        loading: false,
        error: "",
        presets: presetResult.presets,
        invalidPresets: presetResult.invalid,
        workflows: workflowResult.assets,
        workflowInvalid: workflowResult.invalid,
        workflowDetails,
        workflowDetailErrors,
        agents: agentResult.assets,
        agentInvalid: agentResult.invalid,
        profiles: profileResult.assets,
        profileInvalid: profileResult.invalid ?? [],
        prompts: promptResult.assets,
        skills: skillResult.assets,
        commands: commandResult.assets,
        mcps: mcpResult.assets,
      })
    } catch (cause) {
      if (!isCurrentLoad(generation, controller.signal)) return
      setState({
        loading: false,
        error: errorMessage(cause, language.t("home.work.loadError")),
      })
    }
  }

  createEffect(() => {
    const directory = props.owner.directory
    const status = props.owner.status
    const attempt = props.owner.attempt
    void promptAssets.identity()
    void skillAssets.identity()

    const mountKind = untrack(() => state.mountKind)
    const manageKind = untrack(() => state.manageKind)

    if (!promptAssets.available() && mountKind === "prompt") setState({ mountKind: "command", mountSelection: "" })
    if (!skillAssets.available() && mountKind === "skill") setState({ mountKind: "command", mountSelection: "" })
    if (!promptAssets.available() && manageKind === "prompt")
      setState({ manageKind: "command", manageAssetSelection: "" })
    if (!skillAssets.available() && manageKind === "skill")
      setState({ manageKind: "command", manageAssetSelection: "" })

    if (!directory || status !== "connected" || attempt === undefined) {
      untrack(() => {
        cancelPending()
        setState({
          loading: false,
          error: "",
          presets: [],
          invalidPresets: [],
          workflows: [],
          workflowInvalid: [],
          workflowDetails: {},
          workflowDetailErrors: {},
          agents: [],
          agentInvalid: [],
          profiles: [],
          profileInvalid: [],
          prompts: [],
          skills: [],
          commands: [],
          mcps: [],
          saving: false,
          mutatingId: "",
        })
      })

      return
    }

    untrack(() => {
      lifetime.loadGeneration += 1
      lifetime.loadAbort.abort()
      lifetime.loadAbort = new AbortController()
      void loadAll()
    })
  })

  const inventoryByKind = (kind: MountableKind): ScopedInventoryItem[] => {
    if (kind === "prompt") {
      if (!promptAssets.available()) return []
      return state.prompts.map((item) => ({
        kind,
        name: item.name,
        description: item.description,
        relativePath: item.relativePath,
        revision: item.revision,
      }))
    }

    if (kind === "skill") {
      if (!skillAssets.available()) return []
      return state.skills.map((item) => ({
        kind,
        name: item.name,
        description: item.description,
        relativePath: item.relativePath,
        revision: item.revision,
      }))
    }

    if (kind === "command") {
      return state.commands.map((item) => ({
        kind,
        name: item.name,
        description: item.description,
        relativePath: item.relativePath,
        revision: item.revision,
      }))
    }

    if (kind === "workflow") {
      return state.workflows.map((item) => ({
        kind,
        name: item.name,
        description: item.description,
        relativePath: item.relativePath,
        revision: item.revision,
      }))
    }

    if (kind === "agent") {
      return state.agents.map((item) => ({
        kind,
        name: item.name,
        description: item.description,
        relativePath: item.relativePath,
        revision: item.revision,
      }))
    }

    return state.mcps.map((item) => ({
      kind: "mcp",
      name: item.name,
      description: item.description,
      relativePath: item.relativePath,
      revision: item.revision,
    }))
  }

  const runtimeAgents = createMemo(() =>
    props.owner.directory
      ? (props.owner.context?.data.location.agent.list({ directory: props.owner.directory }) ?? [])
      : [],
  )

  const workflowStatusByPath = createMemo(() => {
    const map: Record<string, ReturnType<typeof diagnoseWorkflow>> = {}

    for (const wf of state.workflows) {
      map[wf.relativePath] = diagnoseWorkflow({
        detail: state.workflowDetails[wf.relativePath],
        detailError: state.workflowDetailErrors[wf.relativePath],
        agents: state.agents,
        agentInvalid: state.agentInvalid,
        runtimeAgents: runtimeAgents(),
      })
    }

    return map
  })

  const isAssetPresentInLocation = (ref: WorkDraftLinkedAsset) => {
    const items = inventoryByKind(ref.kind)

    return items.some((item) => item.relativePath === ref.relativePath && item.revision === ref.revision)
  }

  const searchQuery = () => state.search.trim().toLowerCase()

  const sortedPlaybooks = createMemo(() => {
    const enabled = state.presets.filter((preset) => preset.enabled !== false)
    const q = searchQuery()

    const filtered = enabled.filter((preset) => {
      if (state.filter === "workflows" || state.filter === "custom") return false

      if (state.filter === "pinned" && !preset.pinned) return false

      if (state.filter !== "all" && state.filter !== "pinned" && preset.category !== state.filter) return false

      if (!q) return true

      return (
        preset.title.toLowerCase().includes(q) ||
        preset.description.toLowerCase().includes(q) ||
        preset.id.toLowerCase().includes(q) ||
        preset.artifact.filename.toLowerCase().includes(q)
      )
    })

    return filtered.toSorted((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
  })

  const filteredWorkflows = createMemo(() => {
    if (state.filter !== "all" && state.filter !== "workflows") return []
    const q = searchQuery()

    return state.workflows.filter((wf) => {
      if (!q) return true

      return (
        wf.name.toLowerCase().includes(q) ||
        wf.description.toLowerCase().includes(q) ||
        wf.relativePath.toLowerCase().includes(q)
      )
    })
  })

  const filteredProfiles = createMemo(() => {
    if (state.filter !== "all" && state.filter !== "custom") return []
    const q = searchQuery()

    return state.profiles.filter((profile) => {
      if (!q) return true

      return (
        profile.name.toLowerCase().includes(q) ||
        profile.description.toLowerCase().includes(q) ||
        profile.relativePath.toLowerCase().includes(q)
      )
    })
  })

  const launchPlaybookDraft = (preset: WorkPresetPreset) => {
    const server = props.owner.server
    const directory = props.owner.directory

    if (!server || !directory) return

    const presetRefs = (preset.linkedAssets ?? []) as WorkDraftLinkedAsset[]
    const mergedAssets = mergeLinkedAssets(presetRefs, state.tempMounts)
    const workflowBound = mergedAssets.some((asset) => asset.kind === "workflow")

    const work: WorkDraft = {
      source: "preset",
      presetID: preset.id,
      presetRevision: preset.revision,
      presetTitle: preset.title,
      category: preset.category,
      recommendedAgent: workflowBound ? "meta" : (preset.recommendedAgent ?? "work-orchestrator"),
      requireReview: preset.requireReview ?? false,
      output: {
        outputType: preset.outputType,
        artifact: {
          title: preset.artifact.title,
          filename: preset.artifact.filename,
          ...(preset.artifact.relativeDir ? { relativeDir: preset.artifact.relativeDir } : {}),
        },
      },
      ...(workflowBound ? { requiredWorkflow: true } : {}),
      ...(mergedAssets.length > 0 ? { linkedAssets: mergedAssets } : {}),
    }

    void tabs.newDraft({ server, directory, mode: "work", work })
  }

  const launchWorkflowDraft = (workflow: WorkflowAssetSummary) => {
    const server = props.owner.server
    const directory = props.owner.directory

    if (!server || !directory) return
    const diag = workflowStatusByPath()[workflow.relativePath]

    if (!diag?.healthy) return

    const extraAssets = state.tempMounts.filter(
      (item) => !(item.kind === "workflow" && item.relativePath === workflow.relativePath),
    )

    const linkedAssets = mergeLinkedAssets(
      [{ kind: "workflow", relativePath: workflow.relativePath, revision: workflow.revision }],
      extraAssets,
    )

    const work: WorkDraft = {
      source: "workflow",
      workflowID: workflow.name,
      workflowRelativePath: workflow.relativePath,
      workflowRevision: workflow.revision,
      recommendedAgent: "meta",
      requiredWorkflow: true,
      linkedAssets,
    }

    void tabs.newDraft({ server, directory, mode: "work", work })
  }

  const launchFreeformDraft = () => {
    const server = props.owner.server
    const directory = props.owner.directory

    if (!server || !directory) return

    const linkedAssets = [...state.tempMounts]
    const workflowBound = linkedAssets.some((asset) => asset.kind === "workflow")

    const work: WorkDraft = {
      source: "ad-hoc",
      recommendedAgent: workflowBound ? "meta" : "work-orchestrator",
      ...(workflowBound ? { requiredWorkflow: true } : {}),
      ...(linkedAssets.length > 0 ? { linkedAssets } : {}),
    }

    void tabs.newDraft({ server, directory, mode: "work", work })
  }

  const addTempMount = () => {
    if (!assetAvailable(state.mountKind)) return
    const items = inventoryByKind(state.mountKind)
    const selected = items.find((item) => item.relativePath === state.mountSelection) ?? items[0]

    if (!selected) return

    const ref = toAssetRef(selected)
    setState("tempMounts", mergeLinkedAssets(state.tempMounts, [ref]))
  }

  const removeTempMount = (ref: WorkDraftLinkedAsset) => {
    const target = assetKey(ref)
    setState(
      "tempMounts",
      state.tempMounts.filter((item) => assetKey(item) !== target),
    )
  }

  const addFormLinkedAsset = () => {
    if (!assetAvailable(state.manageKind)) return
    const items = inventoryByKind(state.manageKind)
    const selected = items.find((item) => item.relativePath === state.manageAssetSelection) ?? items[0]

    if (!selected) return
    const ref = toAssetRef(selected)
    setState("form", "linkedAssets", mergeLinkedAssets(state.form.linkedAssets, [ref]))
  }

  const removeFormLinkedAsset = (ref: WorkDraftLinkedAsset) => {
    const target = assetKey(ref)
    setState(
      "form",
      "linkedAssets",
      state.form.linkedAssets.filter((item) => assetKey(item) !== target),
    )
  }

  async function populateFormFromPreset(preset: WorkPresetPreset, mode: "edit" | "clone") {
    const client = props.owner.client
    const directory = props.owner.directory

    if (!client || !directory) return

    lifetime.mutateAbort.abort()
    const controller = new AbortController()
    lifetime.mutateAbort = controller
    const generation = ++lifetime.mutateGeneration
    setState({ mutatingId: preset.id, manageError: "", manageNotice: "" })

    try {
      const full = await client["work-preset"].content(
        {
          directory,
          id: preset.id,
          ...(preset.origin && preset.origin !== "builtin" && preset.relativePath
            ? { scope: preset.origin, path: preset.relativePath }
            : {}),
        },
        { signal: controller.signal },
      )

      if (!isCurrentMutate(generation, controller.signal)) return

      const cloneID = `${full.id}-custom`
      const editScope: AssetPlacementScope =
        full.origin === "global" || full.origin === "project" || full.origin === "location" ? full.origin : "location"

      setState({
        tab: "manage",
        mutatingId: "",
        form: {
          mode: mode === "edit" ? "edit" : "create",
          scope: mode === "edit" ? editScope : "location",
          relativePath: mode === "edit" ? (full.relativePath ?? `${full.id}.md`) : `${cloneID}.md`,
          baseRevision: mode === "edit" ? full.revision : undefined,
          id: mode === "edit" ? full.id : cloneID,
          title: mode === "edit" ? full.title : `${full.title} (Custom)`,
          category: full.category,
          description: full.description,
          guided: full.guided,
          recommendedAgent: full.recommendedAgent ?? "work-orchestrator",
          requireReview: full.requireReview ?? false,
          outputType: full.outputType,
          artifactTitle: full.artifact.title,
          artifactFilename: full.artifact.filename,
          artifactRelativeDir: full.artifact.relativeDir ?? "",
          questions: full.questions.slice(0, MAX_QUESTIONS).map((question) => ({
            key: question.key,
            prompt: question.prompt,
            required: question.required,
            optionsText: (question.options ?? []).join(", "),
          })),
          guidance: full.content ?? full.guidance,
          linkedAssets: [...(full.linkedAssets ?? [])] as WorkDraftLinkedAsset[],
        },
      })
    } catch (cause) {
      if (!isCurrentMutate(generation, controller.signal)) return
      setState({
        mutatingId: "",
        manageError: errorMessage(cause, language.t("home.work.loadError")),
      })
    }
  }

  async function togglePreference(preset: WorkPresetPreset, patch: { pinned?: boolean; enabled?: boolean }) {
    const client = props.owner.client
    const directory = props.owner.directory

    if (!client || !directory) return

    lifetime.mutateAbort.abort()
    const controller = new AbortController()
    lifetime.mutateAbort = controller
    const generation = ++lifetime.mutateGeneration
    setState({ mutatingId: preset.id, manageError: "", manageNotice: "" })

    try {
      await client["work-preset"].preferences(
        { directory, id: preset.id, scope: "location", ...patch },
        { signal: controller.signal },
      )

      if (!isCurrentMutate(generation, controller.signal)) return
      setState({ mutatingId: "" })
      await loadAll()
    } catch (cause) {
      if (!isCurrentMutate(generation, controller.signal)) return
      setState({
        mutatingId: "",
        manageError: errorMessage(cause, language.t("common.requestFailed")),
      })
    }
  }

  async function saveForm(event: SubmitEvent) {
    event.preventDefault()
    const client = props.owner.client
    const directory = props.owner.directory

    if (!client || !directory || state.saving) return

    lifetime.mutateAbort.abort()
    const controller = new AbortController()
    lifetime.mutateAbort = controller
    const generation = ++lifetime.mutateGeneration
    setState({ saving: true, manageError: "", manageNotice: "" })

    const form = state.form
    const trimmedDir = form.artifactRelativeDir.trim()
    const questions = form.questions
      .filter((question) => question.key.trim() && question.prompt.trim())
      .slice(0, MAX_QUESTIONS)
      .map((question) => {
        const options = question.optionsText
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)

        return {
          key: question.key.trim(),
          prompt: question.prompt.trim(),
          required: question.required,
          ...(options.length > 0 ? { options } : {}),
        }
      })

    try {
      const saved = await client["work-preset"].apply(
        {
          directory,
          scope: form.scope,
          relativePath: form.relativePath.trim() || `${form.id.trim()}.md`,
          ...(form.baseRevision ? { baseRevision: form.baseRevision } : {}),
          overwrite: form.mode === "edit",
          candidate: {
            id: form.id.trim(),
            title: form.title.trim(),
            category: form.category,
            description: form.description.trim(),
            guided: form.guided,
            guidance: form.guidance.trim(),
            questions,
            outputType: form.outputType,
            artifact: {
              title: form.artifactTitle.trim() || form.title.trim(),
              filename: form.artifactFilename.trim() || `${form.id.trim()}.md`,
              ...(trimmedDir ? { relativeDir: trimmedDir } : {}),
            },
            recommendedAgent: form.recommendedAgent,
            requireReview: form.requireReview,
            linkedAssets: form.linkedAssets,
          },
        },
        { signal: controller.signal },
      )

      if (!isCurrentMutate(generation, controller.signal)) return
      setState({
        saving: false,
        manageNotice: language.t("home.work.manage.savedNotice"),
        form: {
          ...state.form,
          mode: "edit",
          relativePath: saved.relativePath ?? (form.relativePath.trim() || `${saved.id}.md`),
          baseRevision: saved.revision,
        },
      })
      await loadAll()
    } catch (cause) {
      if (!isCurrentMutate(generation, controller.signal)) return
      setState({
        saving: false,
        manageError: errorMessage(cause, language.t("common.requestFailed")),
      })
    }
  }

  async function deletePreset(preset: WorkPresetPreset) {
    const client = props.owner.client
    const directory = props.owner.directory

    if (!client || !directory || !preset.relativePath) return

    if (preset.origin !== "global" && preset.origin !== "project" && preset.origin !== "location") return

    lifetime.mutateAbort.abort()
    const controller = new AbortController()
    lifetime.mutateAbort = controller
    const generation = ++lifetime.mutateGeneration
    setState({ mutatingId: preset.id, manageError: "", manageNotice: "" })

    try {
      await client["work-preset"].remove(
        {
          directory,
          scope: preset.origin,
          relativePath: preset.relativePath,
          baseRevision: preset.revision,
        },
        { signal: controller.signal },
      )

      if (!isCurrentMutate(generation, controller.signal)) return
      setState({
        mutatingId: "",
        manageNotice: language.t("home.work.manage.deletedNotice"),
        ...(state.form.mode === "edit" && state.form.id === preset.id ? { form: emptyForm() } : {}),
      })
      await loadAll()
    } catch (cause) {
      if (!isCurrentMutate(generation, controller.signal)) return
      setState({
        mutatingId: "",
        manageError: errorMessage(cause, language.t("common.requestFailed")),
      })
    }
  }

  const handleTabKeyDown = (event: KeyboardEvent, index: number) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") return
    event.preventDefault()

    const rtl = language.direction() === "rtl"
    const forward = rtl ? event.key === "ArrowLeft" : event.key === "ArrowRight"

    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? WORK_TABS.length - 1
          : forward
            ? (index + 1) % WORK_TABS.length
            : (index - 1 + WORK_TABS.length) % WORK_TABS.length

    const nextTab = WORK_TABS[nextIndex]

    if (nextTab) setState("tab", nextTab)
  }

  const isPresetBrokenWorkflow = (preset: WorkPresetPreset) =>
    (preset.linkedAssets ?? []).some((ref) => {
      if (ref.kind !== "workflow") return false
      const diag = workflowStatusByPath()[ref.relativePath]

      return diag ? !diag.healthy : false
    })

  return (
    <section data-component="work-workbench" aria-label={language.t("home.work.title")}>
      <div data-slot="work-header">
        <h2>{language.t("home.work.title")}</h2>
        <div role="tablist" aria-label={language.t("home.work.tabs.label")} data-slot="work-tablist">
          <For each={WORK_TABS}>
            {(tab, index) => (
              <button
                type="button"
                role="tab"
                data-slot="work-tab"
                aria-selected={state.tab === tab}
                tabIndex={state.tab === tab ? 0 : -1}
                onClick={() => setState("tab", tab)}
                onKeyDown={(event) => handleTabKeyDown(event, index())}
              >
                {language.t(`home.work.tabs.${tab}`)}
              </button>
            )}
          </For>
        </div>
      </div>

      <Show when={!props.owner.directory}>
        <div role="status" data-slot="work-notice">
          <span>{language.t("home.work.noDirectory")}</span>
        </div>
      </Show>

      <Show when={state.invalidPresets.length > 0}>
        <div role="alert" data-slot="work-alert">
          <strong>{language.t("home.work.invalidBannerTitle")}</strong>
          <ul class="flex flex-col gap-1">
            <For each={state.invalidPresets}>
              {(entry) => (
                <li>
                  {language.t("home.work.invalidEntry", {
                    scope: entry.scope,
                    path: entry.relativePath,
                    tag: entry.errorTag,
                    message: entry.message,
                  })}
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>

      <Show when={state.error}>
        {(error) => (
          <div role="alert" data-slot="work-alert">
            <span>{error()}</span>
            <div>
              <Button type="button" size="small" variant="ghost" onClick={() => void loadAll()}>
                {language.t("home.work.retry")}
              </Button>
            </div>
          </div>
        )}
      </Show>

      <Show when={state.loading}>
        <p role="status" class="text-[12px] text-v2-text-text-muted">
          {language.t("home.work.loading")}
        </p>
      </Show>

      <Show when={state.tab === "launch"}>
        <div data-slot="work-controls">
          <input
            type="search"
            data-slot="work-input"
            value={state.search}
            placeholder={language.t("home.work.searchPlaceholder")}
            aria-label={language.t("home.work.searchPlaceholder")}
            onInput={(event) => setState("search", event.currentTarget.value)}
          />
          <div role="group" aria-label={language.t("home.work.filters.label")} data-slot="work-filters">
            <For each={WORK_FILTERS}>
              {(filter) => (
                <button
                  type="button"
                  data-slot="work-filter-pill"
                  aria-pressed={state.filter === filter}
                  onClick={() => setState("filter", filter)}
                >
                  {language.t(`home.work.filters.${filter}`)}
                </button>
              )}
            </For>
          </div>
        </div>

        <Show when={state.filter !== "workflows" && state.filter !== "custom"}>
          <section data-slot="work-section" aria-label={language.t("home.work.sections.playbooks")}>
            <header>
              <h3>{language.t("home.work.sections.playbooks")}</h3>
            </header>
            <div data-slot="work-card-grid">
              <For
                each={sortedPlaybooks()}
                fallback={
                  <p data-slot="work-notice" class="col-span-full">
                    {language.t("home.work.empty.playbooks")}
                  </p>
                }
              >
                {(preset) => {
                  const agent = () =>
                    preset.linkedAssets?.some((item) => item.kind === "workflow")
                      ? "meta"
                      : (preset.recommendedAgent ?? "work-orchestrator")

                  const disabled = () => !props.owner.directory || isPresetBrokenWorkflow(preset)

                  return (
                    <article data-component="work-playbook-card" data-preset-id={preset.id}>
                      <div data-slot="work-card-top">
                        <strong>{preset.title}</strong>
                        <div data-slot="work-badges">
                          <Show when={preset.pinned}>
                            <Badge>{language.t("home.work.badge.pinned")}</Badge>
                          </Show>
                          <Badge>{language.t(`home.work.origin.${preset.origin ?? "builtin"}`)}</Badge>
                          <Badge>{language.t(`home.work.filters.${preset.category}`)}</Badge>
                        </div>
                      </div>
                      <p data-slot="work-card-meta">{preset.description}</p>
                      <div data-slot="work-badges">
                        <Badge>{language.t("home.work.badge.agent", { agent: agent() })}</Badge>
                        <Show when={preset.requireReview}>
                          <Badge>{language.t("home.work.badge.reviewRequired")}</Badge>
                        </Show>
                        <Show when={(preset.linkedAssets?.length ?? 0) > 0}>
                          <Badge>
                            {language.t("home.work.badge.linkedCount", { count: preset.linkedAssets?.length ?? 0 })}
                          </Badge>
                        </Show>
                        <Badge>
                          <bdi dir="auto">
                            {language.t("home.work.badge.output", { filename: preset.artifact.filename })}
                          </bdi>
                        </Badge>
                      </div>
                      <div data-slot="work-card-actions">
                        <Button
                          type="button"
                          size="small"
                          variant="contrast"
                          disabled={disabled()}
                          onClick={() => launchPlaybookDraft(preset)}
                        >
                          {language.t("home.work.action.startDraft")}
                        </Button>
                        <Button
                          type="button"
                          size="small"
                          variant="ghost"
                          disabled={!props.owner.directory || state.mutatingId === preset.id}
                          onClick={() =>
                            void populateFormFromPreset(preset, preset.origin === "builtin" ? "clone" : "edit")
                          }
                        >
                          {language.t("home.work.action.editClone")}
                        </Button>
                      </div>
                    </article>
                  )
                }}
              </For>
            </div>
          </section>
        </Show>

        <Show when={state.filter === "all" || state.filter === "workflows"}>
          <section data-slot="work-section" aria-label={language.t("home.work.sections.workflows")}>
            <header>
              <h3>{language.t("home.work.sections.workflows")}</h3>
            </header>
            <Show when={state.workflowInvalid.length > 0}>
              <div role="alert" data-slot="work-alert">
                <For each={state.workflowInvalid}>
                  {(entry) => (
                    <span>
                      {language.t("home.work.workflow.invalidEntry", {
                        path: entry.relativePath,
                        tag: entry.errorTag,
                      })}
                    </span>
                  )}
                </For>
              </div>
            </Show>
            <div data-slot="work-card-grid">
              <For
                each={filteredWorkflows()}
                fallback={
                  <p data-slot="work-notice" class="col-span-full">
                    {language.t("home.work.empty.workflows")}
                  </p>
                }
              >
                {(workflow) => {
                  const status = () => workflowStatusByPath()[workflow.relativePath]
                  const healthy = () => Boolean(status()?.healthy)

                  return (
                    <article data-component="work-workflow-card" data-workflow-path={workflow.relativePath}>
                      <div data-slot="work-card-top">
                        <strong>{workflow.name}</strong>
                        <Badge>
                          {language.t("home.work.workflow.stepsCount", { count: status()?.stepsCount ?? 0 })}
                        </Badge>
                      </div>
                      <p data-slot="work-card-meta">{workflow.description}</p>
                      <p data-slot="work-card-meta">
                        <bdi dir="ltr">{workflow.relativePath}</bdi>
                      </p>
                      <Show
                        when={healthy()}
                        fallback={
                          <div role="alert" data-slot="work-alert">
                            <Show
                              when={(status()?.missingPaths.length ?? 0) > 0}
                              fallback={<span>{language.t("home.work.workflow.loadFailed")}</span>}
                            >
                              <span>
                                {language.t("home.work.workflow.missingAgents", {
                                  paths: status()?.missingPaths.join(", ") ?? "",
                                })}
                              </span>
                            </Show>
                          </div>
                        }
                      >
                        <Badge>{language.t("home.work.workflow.healthy")}</Badge>
                      </Show>
                      <div data-slot="work-card-actions">
                        <Button
                          type="button"
                          size="small"
                          variant="contrast"
                          disabled={!props.owner.directory || !healthy()}
                          onClick={() => launchWorkflowDraft(workflow)}
                        >
                          {language.t("home.work.action.startInMeta")}
                        </Button>
                      </div>
                    </article>
                  )
                }}
              </For>
            </div>
          </section>
        </Show>

        <Show when={state.filter === "all" || state.filter === "custom"}>
          <section data-slot="work-section" aria-label={language.t("home.work.sections.customProfiles")}>
            <header>
              <h3>{language.t("home.work.sections.customProfiles")}</h3>
            </header>
            <div data-slot="work-card-grid">
              <For
                each={filteredProfiles()}
                fallback={
                  <p data-slot="work-notice" class="col-span-full">
                    {language.t("home.work.empty.customProfiles")}
                  </p>
                }
              >
                {(profile) => (
                  <article data-component="work-custom-profile-card" data-profile-path={profile.relativePath}>
                    <div data-slot="work-card-top">
                      <strong>{profile.name}</strong>
                    </div>
                    <p data-slot="work-card-meta">{profile.description}</p>
                    <p data-slot="work-card-meta">
                      <bdi dir="ltr">{profile.relativePath}</bdi>
                    </p>
                    <div data-slot="work-card-actions">
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        onClick={() => props.home.mode.select("custom")}
                      >
                        {language.t("home.work.action.openInCustom")}
                      </Button>
                    </div>
                  </article>
                )}
              </For>
            </div>
          </section>
        </Show>

        <section data-component="work-adhoc-mounts" aria-label={language.t("home.work.mounts.title")}>
          <div data-slot="work-card-top">
            <strong>{language.t("home.work.mounts.title")}</strong>
            <Button
              type="button"
              size="small"
              variant="contrast"
              disabled={!props.owner.directory}
              onClick={launchFreeformDraft}
            >
              {language.t("home.work.action.freeformDraft")}
            </Button>
          </div>
          <p data-slot="work-card-meta">{language.t("home.work.mounts.hint")}</p>
          <div class="flex flex-wrap items-center gap-2">
            <select
              data-slot="work-select"
              aria-label={language.t("home.work.mounts.kindLabel")}
              value={state.mountKind}
              onChange={(event) => {
                const nextKind = pickOption(MOUNTABLE_KINDS, event.currentTarget.value)
                if (!nextKind) return
                const first = inventoryByKind(nextKind)[0]?.relativePath ?? ""
                setState({ mountKind: nextKind, mountSelection: first })
              }}
            >
              <For each={mountableKinds()}>
                {(kind) => {
                  const option = <option value={kind}>{language.t(`home.work.kinds.${kind}`)}</option>

                  if (kind === "prompt") return <promptAssets.Content>{() => option}</promptAssets.Content>
                  if (kind === "skill") return <skillAssets.Content>{() => option}</skillAssets.Content>
                  return option
                }}
              </For>
            </select>
            <select
              data-slot="work-select"
              class="flex-1"
              aria-label={language.t("home.work.mounts.addAsset")}
              value={state.mountSelection || (inventoryByKind(state.mountKind)[0]?.relativePath ?? "")}
              onChange={(event) => setState("mountSelection", event.currentTarget.value)}
            >
              <Show
                when={state.mountKind === "prompt"}
                fallback={
                  <Show
                    when={state.mountKind === "skill"}
                    fallback={<InventoryOptions items={inventoryByKind(state.mountKind)} />}
                  >
                    <skillAssets.Content>
                      {() => <InventoryOptions items={inventoryByKind(state.mountKind)} />}
                    </skillAssets.Content>
                  </Show>
                }
              >
                <promptAssets.Content>
                  {() => <InventoryOptions items={inventoryByKind(state.mountKind)} />}
                </promptAssets.Content>
              </Show>
            </select>
            <Button
              type="button"
              size="small"
              variant="ghost"
              disabled={!props.owner.directory || inventoryByKind(state.mountKind).length === 0}
              onClick={addTempMount}
            >
              {language.t("home.work.mounts.addAsset")}
            </Button>
            <Show when={state.tempMounts.length > 0}>
              <Button type="button" size="small" variant="ghost" onClick={() => setState("tempMounts", [])}>
                {language.t("home.work.mounts.clearAll")}
              </Button>
            </Show>
          </div>
          <Show
            when={state.tempMounts.length > 0}
            fallback={<p data-slot="work-card-meta">{language.t("home.work.mounts.empty")}</p>}
          >
            <div data-slot="work-chip-list">
              <For each={state.tempMounts}>
                {(mount) => (
                  <span data-slot="work-chip">
                    <span>{language.t(`home.work.kinds.${mount.kind}`)}</span>
                    <bdi dir="ltr">{mount.relativePath}</bdi>
                    <button
                      type="button"
                      aria-label={language.t("home.work.mounts.removeAsset", { path: mount.relativePath })}
                      onClick={() => removeTempMount(mount)}
                    >
                      ×
                    </button>
                  </span>
                )}
              </For>
            </div>
          </Show>
        </section>
      </Show>

      <Show when={state.tab === "manage"}>
        <Show when={state.manageError}>
          {(error) => (
            <div role="alert" data-slot="work-alert">
              <span>{error()}</span>
            </div>
          )}
        </Show>
        <Show when={state.manageNotice}>
          {(notice) => (
            <div role="status" data-slot="work-notice">
              <span>{notice()}</span>
            </div>
          )}
        </Show>

        <div data-slot="work-manage-grid">
          <section data-slot="work-manage-list" aria-label={language.t("home.work.manage.catalogTitle")}>
            <div data-slot="work-card-top">
              <h3>{language.t("home.work.manage.catalogTitle")}</h3>
              <Button
                type="button"
                size="small"
                variant="ghost"
                onClick={() => setState({ form: emptyForm(), manageError: "", manageNotice: "" })}
              >
                {language.t("home.work.manage.newPlaybook")}
              </Button>
            </div>
            <For each={state.presets}>
              {(preset) => (
                <article data-slot="work-manage-item" data-manage-preset-id={preset.id}>
                  <div data-slot="work-card-top">
                    <strong>{preset.title}</strong>
                    <div data-slot="work-badges">
                      <Badge>{language.t(`home.work.origin.${preset.origin ?? "builtin"}`)}</Badge>
                      <Show when={preset.pinned}>
                        <Badge>{language.t("home.work.badge.pinned")}</Badge>
                      </Show>
                      <Show when={preset.enabled === false}>
                        <Badge>{language.t("home.work.badge.disabled")}</Badge>
                      </Show>
                    </div>
                  </div>
                  <p data-slot="work-card-meta">
                    <bdi dir="ltr">{preset.relativePath ?? preset.id}</bdi>
                  </p>
                  <div data-slot="work-card-actions">
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      disabled={!props.owner.directory || state.mutatingId === preset.id}
                      onClick={() => void togglePreference(preset, { pinned: !preset.pinned })}
                    >
                      {language.t(preset.pinned ? "home.work.manage.unpin" : "home.work.manage.pin")}
                    </Button>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      disabled={!props.owner.directory || state.mutatingId === preset.id}
                      onClick={() => void togglePreference(preset, { enabled: preset.enabled === false })}
                    >
                      {language.t(preset.enabled === false ? "home.work.manage.enable" : "home.work.manage.disable")}
                    </Button>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      disabled={!props.owner.directory || state.mutatingId === preset.id}
                      onClick={() => void populateFormFromPreset(preset, "clone")}
                    >
                      {language.t("home.work.manage.clone")}
                    </Button>
                    <Show when={preset.origin && preset.origin !== "builtin"}>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        disabled={!props.owner.directory || state.mutatingId === preset.id}
                        onClick={() => void populateFormFromPreset(preset, "edit")}
                      >
                        {language.t("home.work.manage.edit")}
                      </Button>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        disabled={!props.owner.directory || state.mutatingId === preset.id}
                        onClick={() => void deletePreset(preset)}
                      >
                        {language.t("home.work.manage.delete")}
                      </Button>
                    </Show>
                  </div>
                </article>
              )}
            </For>
          </section>

          <form
            data-component="work-manage-form"
            aria-label={
              state.form.mode === "edit"
                ? language.t("home.work.manage.formTitleEdit", { id: state.form.id })
                : language.t("home.work.manage.formTitleCreate")
            }
            onSubmit={(event) => void saveForm(event)}
          >
            <div data-slot="work-card-top">
              <h3>
                {state.form.mode === "edit"
                  ? language.t("home.work.manage.formTitleEdit", { id: state.form.id })
                  : language.t("home.work.manage.formTitleCreate")}
              </h3>
              <Button
                type="button"
                size="small"
                variant="ghost"
                onClick={() => setState({ form: emptyForm(), manageError: "", manageNotice: "" })}
              >
                {language.t("home.work.manage.resetForm")}
              </Button>
            </div>

            <div data-slot="work-form-row">
              <label data-slot="work-field">
                <span>{language.t("home.work.manage.scope")}</span>
                <select
                  data-slot="work-select"
                  value={state.form.scope}
                  disabled={state.form.mode === "edit"}
                  onChange={(event) => {
                    const nextScope = pickOption(SCOPES, event.currentTarget.value)
                    if (nextScope) setState("form", "scope", nextScope)
                  }}
                >
                  <For each={SCOPES}>
                    {(scope) => <option value={scope}>{language.t(`home.work.origin.${scope}`)}</option>}
                  </For>
                </select>
              </label>
              <label data-slot="work-field">
                <span>{language.t("home.work.manage.id")}</span>
                <input
                  data-slot="work-input"
                  required
                  value={state.form.id}
                  onInput={(event) => setState("form", "id", event.currentTarget.value)}
                />
              </label>
            </div>

            <div data-slot="work-form-row">
              <label data-slot="work-field">
                <span>{language.t("home.work.manage.relativePath")}</span>
                <input
                  data-slot="work-input"
                  value={state.form.relativePath}
                  placeholder="my-playbook.md"
                  onInput={(event) => setState("form", "relativePath", event.currentTarget.value)}
                />
              </label>
              <label data-slot="work-field">
                <span>{language.t("home.work.manage.titleLabel")}</span>
                <input
                  data-slot="work-input"
                  required
                  value={state.form.title}
                  onInput={(event) => setState("form", "title", event.currentTarget.value)}
                />
              </label>
            </div>

            <div data-slot="work-form-row">
              <label data-slot="work-field">
                <span>{language.t("home.work.manage.category")}</span>
                <select
                  data-slot="work-select"
                  value={state.form.category}
                  onChange={(event) => {
                    const nextCategory = pickOption(CATEGORIES, event.currentTarget.value)
                    if (nextCategory) setState("form", "category", nextCategory)
                  }}
                >
                  <For each={CATEGORIES}>
                    {(cat) => <option value={cat}>{language.t(`home.work.filters.${cat}`)}</option>}
                  </For>
                </select>
              </label>
              <label data-slot="work-field">
                <span>{language.t("home.work.manage.recommendedAgent")}</span>
                <select
                  data-slot="work-select"
                  value={state.form.recommendedAgent}
                  onChange={(event) => {
                    const nextAgent = pickOption(RECOMMENDED_AGENTS, event.currentTarget.value)
                    if (nextAgent) setState("form", "recommendedAgent", nextAgent)
                  }}
                >
                  <For each={RECOMMENDED_AGENTS}>{(agent) => <option value={agent}>{agent}</option>}</For>
                </select>
              </label>
            </div>

            <label data-slot="work-field">
              <span>{language.t("home.work.manage.description")}</span>
              <input
                data-slot="work-input"
                value={state.form.description}
                onInput={(event) => setState("form", "description", event.currentTarget.value)}
              />
            </label>

            <div data-slot="work-form-row">
              <label data-slot="work-field">
                <span>{language.t("home.work.manage.outputType")}</span>
                <select
                  data-slot="work-select"
                  value={state.form.outputType}
                  onChange={(event) => {
                    const nextOutput = pickOption(OUTPUT_TYPES, event.currentTarget.value)
                    if (nextOutput) setState("form", "outputType", nextOutput)
                  }}
                >
                  <For each={OUTPUT_TYPES}>
                    {(type) => <option value={type}>{language.t(`home.work.manage.outputType.${type}`)}</option>}
                  </For>
                </select>
              </label>
              <label data-slot="work-field">
                <span>{language.t("home.work.manage.artifactTitle")}</span>
                <input
                  data-slot="work-input"
                  required
                  value={state.form.artifactTitle}
                  onInput={(event) => setState("form", "artifactTitle", event.currentTarget.value)}
                />
              </label>
            </div>

            <div data-slot="work-form-row">
              <label data-slot="work-field">
                <span>{language.t("home.work.manage.artifactFilename")}</span>
                <input
                  data-slot="work-input"
                  required
                  value={state.form.artifactFilename}
                  onInput={(event) => setState("form", "artifactFilename", event.currentTarget.value)}
                />
              </label>
              <label data-slot="work-field">
                <span>{language.t("home.work.manage.artifactDir")}</span>
                <input
                  data-slot="work-input"
                  value={state.form.artifactRelativeDir}
                  onInput={(event) => setState("form", "artifactRelativeDir", event.currentTarget.value)}
                />
              </label>
            </div>

            <div class="flex flex-wrap gap-4">
              <label class="inline-flex items-center gap-2 text-[12px]">
                <input
                  type="checkbox"
                  checked={state.form.guided}
                  onChange={(event) => setState("form", "guided", event.currentTarget.checked)}
                />
                <span>{language.t("home.work.manage.guided")}</span>
              </label>
              <label class="inline-flex items-center gap-2 text-[12px]">
                <input
                  type="checkbox"
                  checked={state.form.requireReview}
                  onChange={(event) => setState("form", "requireReview", event.currentTarget.checked)}
                />
                <span>{language.t("home.work.manage.requireReview")}</span>
              </label>
            </div>

            <div data-slot="work-field">
              <div data-slot="work-card-top">
                <span>{language.t("home.work.manage.questions")}</span>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  disabled={state.form.questions.length >= MAX_QUESTIONS}
                  onClick={() =>
                    setState("form", "questions", [
                      ...state.form.questions,
                      { key: "", prompt: "", required: true, optionsText: "" },
                    ])
                  }
                >
                  {language.t("home.work.manage.addQuestion")}
                </Button>
              </div>
              <For each={state.form.questions}>
                {(question, index) => (
                  <div class="flex flex-col gap-2 rounded-md border border-v2-border-border-base p-2">
                    <div data-slot="work-form-row">
                      <input
                        data-slot="work-input"
                        placeholder={language.t("home.work.manage.questionKey")}
                        aria-label={language.t("home.work.manage.questionKey")}
                        value={question.key}
                        onInput={(event) => setState("form", "questions", index(), "key", event.currentTarget.value)}
                      />
                      <input
                        data-slot="work-input"
                        placeholder={language.t("home.work.manage.questionPrompt")}
                        aria-label={language.t("home.work.manage.questionPrompt")}
                        value={question.prompt}
                        onInput={(event) => setState("form", "questions", index(), "prompt", event.currentTarget.value)}
                      />
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                      <input
                        data-slot="work-input"
                        class="flex-1"
                        placeholder={language.t("home.work.manage.questionOptions")}
                        aria-label={language.t("home.work.manage.questionOptions")}
                        value={question.optionsText}
                        onInput={(event) =>
                          setState("form", "questions", index(), "optionsText", event.currentTarget.value)
                        }
                      />
                      <label class="inline-flex items-center gap-1 text-[12px]">
                        <input
                          type="checkbox"
                          checked={question.required}
                          onChange={(event) =>
                            setState("form", "questions", index(), "required", event.currentTarget.checked)
                          }
                        />
                        <span>{language.t("home.work.manage.questionRequired")}</span>
                      </label>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        onClick={() =>
                          setState(
                            "form",
                            "questions",
                            state.form.questions.filter((_, itemIndex) => itemIndex !== index()),
                          )
                        }
                      >
                        {language.t("home.work.manage.removeQuestion")}
                      </Button>
                    </div>
                  </div>
                )}
              </For>
            </div>

            <label data-slot="work-field">
              <span>{language.t("home.work.manage.guidance")}</span>
              <textarea
                data-slot="work-textarea"
                required
                value={state.form.guidance}
                onInput={(event) => setState("form", "guidance", event.currentTarget.value)}
              />
            </label>

            <div data-slot="work-field">
              <span>{language.t("home.work.manage.linkedAssets")}</span>
              <div class="flex flex-wrap items-center gap-2">
                <select
                  data-slot="work-select"
                  aria-label={language.t("home.work.manage.linkedAssets")}
                  value={state.manageKind}
                  onChange={(event) => {
                    const nextKind = pickOption(MOUNTABLE_KINDS, event.currentTarget.value)
                    if (!nextKind) return
                    const first = inventoryByKind(nextKind)[0]?.relativePath ?? ""
                    setState({ manageKind: nextKind, manageAssetSelection: first })
                  }}
                >
                  <For each={mountableKinds()}>
                    {(kind) => {
                      const option = <option value={kind}>{language.t(`home.work.kinds.${kind}`)}</option>

                      if (kind === "prompt") return <promptAssets.Content>{() => option}</promptAssets.Content>
                      if (kind === "skill") return <skillAssets.Content>{() => option}</skillAssets.Content>
                      return option
                    }}
                  </For>
                </select>
                <select
                  data-slot="work-select"
                  class="flex-1"
                  aria-label={language.t("home.work.mounts.addAsset")}
                  value={state.manageAssetSelection || (inventoryByKind(state.manageKind)[0]?.relativePath ?? "")}
                  onChange={(event) => setState("manageAssetSelection", event.currentTarget.value)}
                >
                  <Show
                    when={state.manageKind === "prompt"}
                    fallback={
                      <Show
                        when={state.manageKind === "skill"}
                        fallback={<InventoryOptions items={inventoryByKind(state.manageKind)} />}
                      >
                        <skillAssets.Content>
                          {() => <InventoryOptions items={inventoryByKind(state.manageKind)} />}
                        </skillAssets.Content>
                      </Show>
                    }
                  >
                    <promptAssets.Content>
                      {() => <InventoryOptions items={inventoryByKind(state.manageKind)} />}
                    </promptAssets.Content>
                  </Show>
                </select>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  disabled={!props.owner.directory || inventoryByKind(state.manageKind).length === 0}
                  onClick={addFormLinkedAsset}
                >
                  {language.t("home.work.mounts.addAsset")}
                </Button>
              </div>
              <Show
                when={state.form.linkedAssets.length > 0}
                fallback={<p data-slot="work-card-meta">{language.t("home.work.manage.linkedAssetsEmpty")}</p>}
              >
                <div data-slot="work-chip-list">
                  <For each={state.form.linkedAssets}>
                    {(asset) => {
                      const healthy = () => isAssetPresentInLocation(asset)

                      return (
                        <span data-slot="work-chip">
                          <span>{language.t(`home.work.kinds.${asset.kind}`)}</span>
                          <bdi dir="ltr">{asset.relativePath}</bdi>
                          <Show when={assetAvailable(asset.kind)}>
                            <Badge>
                              {language.t(
                                healthy() ? "home.work.manage.assetHealthy" : "home.work.manage.assetMissing",
                              )}
                            </Badge>
                          </Show>
                          <button
                            type="button"
                            aria-label={language.t("home.work.mounts.removeAsset", { path: asset.relativePath })}
                            onClick={() => removeFormLinkedAsset(asset)}
                          >
                            ×
                          </button>
                        </span>
                      )
                    }}
                  </For>
                </div>
              </Show>
            </div>

            <div data-slot="work-card-actions">
              <Button type="submit" size="small" variant="contrast" disabled={!props.owner.directory || state.saving}>
                {language.t(state.saving ? "home.work.manage.saving" : "home.work.manage.save")}
              </Button>
            </div>
          </form>
        </div>
      </Show>
    </section>
  )
}
