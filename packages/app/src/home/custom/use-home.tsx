import {
  isAgentNotFoundError,
  isCompositionResolveError,
  isInvalidRequestError,
  isLocationNotFoundError,
  isUnauthorizedError,
  type CompositionHealth,
  type CustomCompositionPlanOutput,
  type CustomProfileInfo,
  type CustomProfileInvalidEntry,
  type CustomProfileSummary,
  type ModelSelection,
  type SessionInfo,
} from "@omnixa/client/promise"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { Composition } from "@omnixa/schema/composition"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { Select } from "@omnixa/ui/select"
import { createEffect, createMemo, For, onCleanup, Show, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { useWorkspaceView } from "@/runtime/extension/render"
import { errorMessage } from "@/shell/layout/helpers"
import { fromSelection, selectionKey } from "@/providers/models/key"
import type { HomeController } from "../model"
import {
  BUILTIN_ROOTS,
  buildFirstPromptPayload,
  customCompositionChatContext,
  composeDraftFromProfile,
  initialComposeDraft,
  nextInputIDAfterEdit,
  preparePendingBuildStart,
  preparePendingTaskStart,
  type BuildAssetReference,
  type BuiltinRootID,
  type ComposeDraft,
  type CustomWorkspaceState,
  type PendingTaskStart,
  type SelectedUse,
  type TaskMaterial,
} from "./draft"
import { uploadAttachment } from "@/composer/attachments/destination"
import { uuid } from "@/runtime/persistence/uuid"
import { Schema } from "effect"
import { Model } from "@omnixa/schema/model"
import { buildModelOptions, formatSelectedModelLabel, type CustomOwner } from "./shared"

type Progress =
  | { type: "idle" }
  | { type: "building" }
  | { type: "previewing" }
  | { type: "preview"; plan: CustomCompositionPlanOutput }
  | { type: "confirming"; confirmation: PendingTaskStart; pending: boolean }
  | { type: "admitting"; session: SessionInfo; confirmation: PendingTaskStart }
  | { type: "admit-unknown"; session: SessionInfo; confirmation: PendingTaskStart }
  | { type: "created"; session: SessionInfo; opening: boolean }

export function CustomUseHome(props: {
  home: HomeController
  owner: CustomOwner
  active: () => boolean
  current: () => boolean
  storageReady: () => boolean
  flush: () => Promise<void>
  workspace: CustomWorkspaceState
  setSelectedUse: (next: SelectedUse) => void
  setTaskInput: (
    text: string,
    materials: TaskMaterial[],
    pending?: PendingTaskStart,
    selectedBuildAssets?: BuildAssetReference[],
  ) => void
  setSelectedBuildAssets: (assets: BuildAssetReference[], pending?: PendingTaskStart | null) => void
  setPendingStart: (pending: PendingTaskStart | undefined) => void
  openCompose: (draft?: ComposeDraft) => void
  openAssets: () => void
  openChatDraft: (prompt: string) => void
  model: () => ModelSelection | undefined
  defaultModel: () => ModelSelection | undefined
  modelsLoading: () => boolean
  modelError: () => string
  onSelectModel: (model: ModelSelection | undefined) => void
  onRetryModels: () => void
}) {
  const language = useLanguage()
  const promptAssets = useWorkspaceView("prompt-assets")
  const skillAssets = useWorkspaceView("skill-assets")
  const workshopView = useWorkspaceView("custom-workshop")
  const workshopAvailable = () => workshopView.available()
  const lifetime = {
    active: true,
    listRevision: 0,
    detailRevision: 0,
    healthRevision: 0,
    previewRevision: 0,
    buildAssetRevision: 0,
    listAbort: new AbortController(),
    detailAbort: new AbortController(),
    healthAbort: new AbortController(),
    previewAbort: new AbortController(),
    uploadAbort: new AbortController(),
    buildAssetAbort: new AbortController(),
    summaryElement: undefined as HTMLElement | undefined,
    assetPickerTrigger: undefined as HTMLButtonElement | undefined,
  }

  type BuildAssetKind = "skill" | "prompt" | "command" | "agent" | "workflow"
  type BuildAssetOption = { key: string; label: string; path: string; ref: BuildAssetReference }
  const ALL_BUILD_ASSET_KINDS: readonly BuildAssetKind[] = ["skill", "prompt", "command", "agent", "workflow"]

  const [state, setState] = createStore<{
    profiles: CustomProfileSummary[]
    invalidProfiles: CustomProfileInvalidEntry[]
    listing: boolean
    listError: string
    search: string
    filter: "all" | "builtin" | "profiles" | "solo" | "team"
    profileCards: Record<string, { info?: CustomProfileInfo; loading: boolean; error: string }>
    materialPath: string
    buildAssetPickerOpen: boolean
    buildAssetKind: BuildAssetKind
    buildAssetScope: AssetPlacement.Scope
    buildAssetsLoading: boolean
    buildAssetsError: string
    buildAssetOptions: BuildAssetOption[]
    summaryOpen: boolean
    selectedProfile: CustomProfileInfo | undefined
    profileLoading: boolean
    profileError: string
    health: CompositionHealth | undefined
    healthLoading: boolean
    healthError: string
    progress: Progress
    uploading: string
    recovering: boolean
    error: string
  }>({
    profiles: [],
    invalidProfiles: [],
    listing: false,
    listError: "",
    search: "",
    filter: "all",
    profileCards: {},
    materialPath: "",
    buildAssetPickerOpen: false,
    buildAssetKind: "skill",
    buildAssetScope: "project",
    buildAssetsLoading: false,
    buildAssetsError: "",
    buildAssetOptions: [],
    summaryOpen: false,
    selectedProfile: undefined,
    profileLoading: false,
    profileError: "",
    health: undefined,
    healthLoading: false,
    healthError: "",
    progress: { type: "idle" },
    uploading: "",
    recovering: false,
    error: "",
  })

  const current = () => lifetime.active && props.current() && props.active()
  const connected = () => props.owner.context?.sdk.connection.status() === "connected"
  const ready = () =>
    current() && props.storageReady() && connected() && !!props.owner.directory && !!props.owner.client

  const buildAssetAvailable = (kind: BuildAssetKind) =>
    kind === "prompt" ? promptAssets.available() : kind === "skill" ? skillAssets.available() : true
  const buildAssetIdentity = (kind: BuildAssetKind) =>
    kind === "prompt" ? promptAssets.identity() : kind === "skill" ? skillAssets.identity() : undefined
  const visibleBuildAssetKinds = () => ALL_BUILD_ASSET_KINDS.filter((kind) => buildAssetAvailable(kind))
  // Distinguish "not explicitly edited yet" (undefined -> restore from pendingStart.build) from "explicitly cleared" ([]).
  const selectedBuildAssets = (): readonly BuildAssetReference[] =>
    props.workspace.selectedBuildAssets ?? props.workspace.pendingStart?.build?.selectedAssets ?? []

  const busy = () =>
    !!state.uploading ||
    state.recovering ||
    state.progress.type === "building" ||
    state.progress.type === "previewing" ||
    (state.progress.type === "confirming" && state.progress.pending) ||
    state.progress.type === "admitting" ||
    (state.progress.type === "created" && state.progress.opening)

  const previewPlan = () => {
    if (state.progress.type === "preview") return state.progress.plan

    return undefined
  }

  const hasTaskContent = () => props.workspace.taskText.trim().length > 0 || props.workspace.taskMaterials.length > 0

  const effectiveModel = () => (props.workspace.pendingStart ? props.workspace.pendingStart.model : props.model())

  const modelOptions = createMemo(() =>
    buildModelOptions({
      owner: props.owner,
      selected: effectiveModel(),
      language,
    }),
  )

  const modelLabel = () =>
    formatSelectedModelLabel({
      owner: props.owner,
      selected: effectiveModel(),
      plan: previewPlan(),
      defaultModel: props.defaultModel(),
      language,
    })

  const queryText = () => state.search.trim().toLowerCase()

  const filteredBuiltins = createMemo(() => {
    if (state.filter === "profiles" || state.filter === "team") return []
    const q = queryText()

    return BUILTIN_ROOTS.filter((id) => {
      if (!q) return true
      const title = language.t(`home.custom.root.${id}`).toLowerCase()
      const desc = language.t(`home.custom.use.builtin.${id}.desc`).toLowerCase()

      return id.includes(q) || title.includes(q) || desc.includes(q)
    })
  })

  const filteredProfiles = createMemo(() => {
    if (state.filter === "builtin") return []
    const q = queryText()

    return state.profiles.filter((profile) => {
      const info = cardInfo(profile)
      if (info && state.filter === "solo" && info.profile.agents.length > 0) return false
      if (info && state.filter === "team" && info.profile.agents.length === 0) return false
      if (!q) return true

      return (
        profile.name.toLowerCase().includes(q) ||
        profile.description.toLowerCase().includes(q) ||
        profile.relativePath.toLowerCase().includes(q)
      )
    })
  })

  const visibleCards = new Map<Element, CustomProfileSummary>()
  const observer = new IntersectionObserver((entries) => {
    entries
      .filter((entry) => entry.isIntersecting)
      .forEach((entry) => {
        const profile = visibleCards.get(entry.target)
        if (!profile || !ready()) return
        observer.unobserve(entry.target)
        void loadCardDetail(profile)
      })
  })

  function cardInfo(profile: CustomProfileSummary) {
    const info = state.profileCards[profile.relativePath]?.info ?? state.selectedProfile
    return info?.relativePath === profile.relativePath && info.revision === profile.revision ? info : undefined
  }

  async function loadCardDetail(profile: CustomProfileSummary) {
    const client = props.owner.client
    const directory = props.owner.directory
    if (!ready() || !client || !directory || cardInfo(profile)) return
    if (state.profileCards[profile.relativePath]?.loading) return
    const revision = lifetime.listRevision
    const signal = lifetime.listAbort.signal
    setState("profileCards", profile.relativePath, { loading: true, error: "" })
    try {
      const info = await client["custom-profile"].content({ directory, path: profile.relativePath }, { signal })
      if (!current() || signal.aborted || revision !== lifetime.listRevision) return
      setState("profileCards", profile.relativePath, { info, loading: false, error: "" })
    } catch (error) {
      if (!current() || signal.aborted || revision !== lifetime.listRevision) return
      setState("profileCards", profile.relativePath, {
        loading: false,
        error: errorMessage(error, language.t("home.custom.profile.error.content")),
      })
    }
  }

  const equipment = (info: CustomProfileInfo) =>
    Object.values(info.profile.bindings ?? {}).reduce(
      (counts, binding) => ({
        prompts: counts.prompts + (binding.prompts?.length ?? 0),
        skills: counts.skills + (binding.skills?.length ?? 0),
        commands: counts.commands + (binding.commands?.length ?? 0),
      }),
      { prompts: 0, skills: 0, commands: 0 },
    )

  onCleanup(() => {
    lifetime.active = false
    observer.disconnect()
    visibleCards.clear()
    lifetime.listAbort.abort()
    lifetime.detailAbort.abort()
    lifetime.healthAbort.abort()
    lifetime.previewAbort.abort()
    lifetime.uploadAbort.abort()
    lifetime.buildAssetAbort.abort()
  })

  createEffect(() => {
    if (props.workspace.pendingStart || busy()) return
    if (state.progress.type !== "confirming" && state.progress.type !== "admit-unknown") return
    untrack(() => setState({ progress: { type: "idle" }, error: "" }))
  })

  // Load saved profiles only when Surface ① is active and persisted storage has hydrated.
  createEffect(() => {
    const active = props.active()
    const hydrated = props.storageReady()
    const attempt = props.owner.context?.sdk.connection.attempt()
    const isConnected = connected()

    if (!active || !hydrated || !isConnected || attempt === undefined) {
      untrack(() => {
        lifetime.listRevision += 1
        lifetime.detailRevision += 1
        lifetime.healthRevision += 1
        lifetime.buildAssetRevision += 1
        lifetime.listAbort.abort()
        lifetime.listAbort = new AbortController()
        lifetime.detailAbort.abort()
        lifetime.detailAbort = new AbortController()
        lifetime.healthAbort.abort()
        lifetime.healthAbort = new AbortController()
        lifetime.buildAssetAbort.abort()
        lifetime.buildAssetAbort = new AbortController()
        setState({ buildAssetOptions: [], buildAssetsLoading: false, buildAssetsError: "" })

        if (!isConnected) {
          lifetime.previewRevision += 1
          lifetime.previewAbort.abort()
          lifetime.previewAbort = new AbortController()
          setState("recovering", false)
          const progress = state.progress
          if (progress.type === "preview" || progress.type === "previewing" || progress.type === "building") {
            setState({ progress: { type: "idle" }, error: "" })
          }
          if (progress.type === "confirming") setState("progress", { ...progress, pending: false })
          if (progress.type === "admitting") setState("progress", { ...progress, type: "admit-unknown" })
          if (progress.type === "created") setState("progress", { ...progress, opening: false })
        }
      })

      return
    }

    untrack(() => void loadProfiles())
  })

  // Honor WorkspaceView extension availability/reloads and scope/kind switches as the single picker loader.
  createEffect(() => {
    const workshopEnabled = workshopAvailable()
    const open = state.buildAssetPickerOpen
    const kind = state.buildAssetKind
    const scope = state.buildAssetScope
    const isAvailable = workshopEnabled && buildAssetAvailable(kind)
    const viewIdentity = buildAssetIdentity(kind)
    const active = props.active()
    const hydrated = props.storageReady()
    const isConnected = connected()
    const attempt = props.owner.context?.sdk.connection.attempt()

    if (!isAvailable) {
      untrack(() => {
        lifetime.buildAssetRevision += 1
        lifetime.buildAssetAbort.abort()
        lifetime.buildAssetAbort = new AbortController()
        setState({
          ...(workshopEnabled ? {} : { buildAssetPickerOpen: false }),
          buildAssetOptions: [],
          buildAssetsLoading: false,
          buildAssetsError: "",
        })
        if (!workshopEnabled) return
        const fallback = visibleBuildAssetKinds()[0]
        if (fallback && fallback !== kind) setState("buildAssetKind", fallback)
      })
      return
    }

    if (!open || !active || !hydrated || !isConnected || attempt === undefined) return
    void viewIdentity
    untrack(() => void loadBuildAssets(kind, scope))
  })

  // Load selected profile content on-demand when a profile is selected while Surface ① is active.
  createEffect(() => {
    const selected = props.workspace.selectedUse
    const active = props.active()
    const hydrated = props.storageReady()
    const isConnected = connected()

    if (!active || !hydrated || !isConnected || selected.kind !== "profile") {
      untrack(() => {
        if (selected.kind !== "profile") {
          setState({ selectedProfile: undefined, profileError: "", health: undefined, healthError: "" })
        }
      })

      return
    }

    const path = selected.path
    untrack(() => void loadProfileDetail(path))
  })

  function cancelPreview() {
    lifetime.previewRevision += 1
    lifetime.previewAbort.abort()
    lifetime.previewAbort = new AbortController()
    setState({ progress: { type: "idle" }, error: "" })
  }

  async function loadProfiles() {
    const client = props.owner.client
    const directory = props.owner.directory

    if (!ready() || !client || !directory) return
    lifetime.listAbort.abort()
    const controller = new AbortController()
    lifetime.listAbort = controller
    const revision = ++lifetime.listRevision
    setState({ listing: true, listError: "", profileCards: {} })

    try {
      const answer = await client["custom-profile"].list({ directory }, { signal: controller.signal })

      if (!current() || revision !== lifetime.listRevision) return
      setState({ profiles: answer.assets, invalidProfiles: answer.invalid, listing: false })
    } catch (error) {
      if (!current() || revision !== lifetime.listRevision) return
      setState({ listing: false, listError: errorMessage(error, language.t("home.custom.profile.error.list")) })
    }
  }

  async function loadProfileDetail(path: string) {
    const client = props.owner.client
    const directory = props.owner.directory

    if (!ready() || !client || !directory) return
    lifetime.detailAbort.abort()
    const controller = new AbortController()
    lifetime.detailAbort = controller
    const revision = ++lifetime.detailRevision
    setState({
      profileLoading: true,
      profileError: "",
      selectedProfile: undefined,
      health: undefined,
      healthError: "",
    })

    const cached = state.profileCards[path]?.info
    if (
      cached &&
      state.profiles.some((profile) => profile.relativePath === path && profile.revision === cached.revision)
    ) {
      setState({ selectedProfile: cached, profileLoading: false })
      return
    }

    try {
      const info = await client["custom-profile"].content({ directory, path }, { signal: controller.signal })

      if (!current() || revision !== lifetime.detailRevision) return
      setState({ selectedProfile: info, profileLoading: false })
    } catch (error) {
      if (!current() || revision !== lifetime.detailRevision) return
      setState({
        profileLoading: false,
        profileError: errorMessage(error, language.t("home.custom.profile.error.content")),
      })
    }
  }

  async function checkHealth() {
    const selected = props.workspace.selectedUse
    const client = props.owner.client
    const directory = props.owner.directory

    if (!ready() || !client || !directory || selected.kind !== "profile" || state.healthLoading) return
    lifetime.healthAbort.abort()
    const controller = new AbortController()
    lifetime.healthAbort = controller
    const revision = ++lifetime.healthRevision
    setState({ healthLoading: true, healthError: "", health: undefined })

    try {
      const health = await client["custom-composition"].health(
        { directory, path: selected.path },
        { signal: controller.signal },
      )

      if (!current() || revision !== lifetime.healthRevision) return
      setState({ health, healthLoading: false })
    } catch (error) {
      if (!current() || revision !== lifetime.healthRevision) return
      setState({ healthLoading: false, healthError: errorMessage(error, language.t("home.custom.use.healthError")) })
    }
  }

  const targetLocked = () => Boolean(props.workspace.pendingStart?.build)

  function selectTarget(next: SelectedUse) {
    if (busy() || targetLocked()) return
    cancelPreview()
    props.setSelectedUse(next)
  }

  function viewConfiguration(next: SelectedUse) {
    selectTarget(next)
    setState("summaryOpen", true)
    if (window.matchMedia("(max-width: 1023px)").matches) {
      lifetime.summaryElement?.scrollIntoView({ block: "start" })
    }
    lifetime.summaryElement?.focus({ preventScroll: true })
  }

  function buildAssetKey(ref: BuildAssetReference) {
    const scope = "target" in ref && ref.target ? `${ref.target.scope}:${ref.target.root}` : ""
    return `${ref.kind}:${scope}:${ref.relativePath}:${ref.revision}`
  }

  async function loadBuildAssets(
    kind: BuildAssetKind = state.buildAssetKind,
    scope: AssetPlacement.Scope = state.buildAssetScope,
  ) {
    const client = props.owner.client
    const directory = props.owner.directory
    lifetime.buildAssetRevision += 1
    const revision = lifetime.buildAssetRevision
    lifetime.buildAssetAbort.abort()
    const controller = new AbortController()
    lifetime.buildAssetAbort = controller
    setState({ buildAssetOptions: [], buildAssetsLoading: false, buildAssetsError: "" })
    if (!ready() || !client || !directory || !buildAssetAvailable(kind)) return
    const viewIdentity = buildAssetIdentity(kind)
    setState({ buildAssetsLoading: true, buildAssetsError: "" })
    try {
      const options: BuildAssetOption[] = []
      if (kind === "skill") {
        const res = await client["skill-asset"].list({ directory, scope }, { signal: controller.signal })
        for (const item of res.assets) {
          const ref: BuildAssetReference = {
            kind: "skill",
            relativePath: item.relativePath,
            revision: item.revision,
            ...(res.target ? { target: { scope: res.target.scope, root: res.target.root } } : {}),
            consumer: "orchestrator",
          }
          options.push({ key: buildAssetKey(ref), label: item.name, path: item.relativePath, ref })
        }
      }
      if (kind === "prompt") {
        const res = await client["prompt-asset"].list({ directory, scope }, { signal: controller.signal })
        for (const item of res.assets) {
          const ref: BuildAssetReference = {
            kind: "prompt",
            relativePath: item.relativePath,
            revision: item.revision,
            ...(res.target ? { target: { scope: res.target.scope, root: res.target.root } } : {}),
            consumer: "orchestrator",
          }
          options.push({ key: buildAssetKey(ref), label: item.name, path: item.relativePath, ref })
        }
      }
      if (kind === "command") {
        const res = await client["command-asset"].list({ directory, scope }, { signal: controller.signal })
        for (const item of res.assets) {
          const ref: BuildAssetReference = {
            kind: "command",
            relativePath: item.relativePath,
            revision: item.revision,
            ...(res.target ? { target: { scope: res.target.scope, root: res.target.root } } : {}),
            consumer: "orchestrator",
          }
          options.push({ key: buildAssetKey(ref), label: item.name, path: item.relativePath, ref })
        }
      }
      if (kind === "agent") {
        const res = await client["agent-asset"].list({ directory }, { signal: controller.signal })
        for (const item of res.assets) {
          const ref: BuildAssetReference = {
            kind: "agent",
            relativePath: item.relativePath,
            revision: item.revision,
            name: item.name,
          }
          options.push({ key: buildAssetKey(ref), label: item.name, path: item.relativePath, ref })
        }
      }
      if (kind === "workflow") {
        const res = await client["workflow-asset"].list({ directory }, { signal: controller.signal })
        for (const item of res.assets) {
          const ref: BuildAssetReference = {
            kind: "workflow",
            relativePath: item.relativePath,
            revision: item.revision,
            name: item.name,
          }
          options.push({ key: buildAssetKey(ref), label: item.name, path: item.relativePath, ref })
        }
      }
      if (
        !current() ||
        revision !== lifetime.buildAssetRevision ||
        !buildAssetAvailable(kind) ||
        buildAssetIdentity(kind) !== viewIdentity
      )
        return
      setState({ buildAssetOptions: options, buildAssetsLoading: false, buildAssetsError: "" })
    } catch (error) {
      if (
        !current() ||
        revision !== lifetime.buildAssetRevision ||
        !buildAssetAvailable(kind) ||
        buildAssetIdentity(kind) !== viewIdentity
      )
        return
      setState({
        buildAssetOptions: [],
        buildAssetsLoading: false,
        buildAssetsError: errorMessage(error, language.t("home.custom.assets.error")),
      })
    }
  }

  function closeBuildAssetPicker(restoreFocus = false) {
    lifetime.buildAssetRevision += 1
    lifetime.buildAssetAbort.abort()
    lifetime.buildAssetAbort = new AbortController()
    setState({ buildAssetPickerOpen: false, buildAssetOptions: [], buildAssetsLoading: false, buildAssetsError: "" })
    if (restoreFocus) lifetime.assetPickerTrigger?.focus()
  }

  function toggleBuildAssetPicker() {
    const nextOpen = !state.buildAssetPickerOpen
    if (!nextOpen) {
      closeBuildAssetPicker()
      return
    }
    const nextKind = buildAssetAvailable(state.buildAssetKind) ? state.buildAssetKind : visibleBuildAssetKinds()[0]
    if (!nextKind) {
      setState({ buildAssetPickerOpen: true, buildAssetOptions: [], buildAssetsLoading: false, buildAssetsError: "" })
      return
    }
    setState({
      buildAssetKind: nextKind,
      buildAssetPickerOpen: true,
      buildAssetOptions: [],
      buildAssetsLoading: false,
      buildAssetsError: "",
    })
  }

  function selectBuildAssetKind(kind: BuildAssetKind) {
    if (!buildAssetAvailable(kind)) return
    lifetime.buildAssetRevision += 1
    lifetime.buildAssetAbort.abort()
    lifetime.buildAssetAbort = new AbortController()
    setState({ buildAssetKind: kind, buildAssetOptions: [], buildAssetsLoading: false, buildAssetsError: "" })
  }

  function selectBuildAssetScope(scope: AssetPlacement.Scope) {
    lifetime.buildAssetRevision += 1
    lifetime.buildAssetAbort.abort()
    lifetime.buildAssetAbort = new AbortController()
    setState({ buildAssetScope: scope, buildAssetOptions: [], buildAssetsLoading: false, buildAssetsError: "" })
  }

  function toggleBuildAsset(ref: BuildAssetReference) {
    const currentAssets = selectedBuildAssets()
    const key = buildAssetKey(ref)
    const exists = currentAssets.some((item) => buildAssetKey(item) === key)
    const next = exists ? currentAssets.filter((item) => buildAssetKey(item) !== key) : [...currentAssets, ref]
    if (props.workspace.pendingStart?.build) {
      const nextPending = nextInputIDAfterEdit(
        props.workspace.pendingStart,
        props.workspace.taskText,
        props.workspace.taskMaterials,
        next,
      )
      props.setSelectedBuildAssets(next, nextPending ?? null)
      return
    }
    props.setSelectedBuildAssets(next)
  }

  function updateTaskText(nextText: string) {
    const nextPending = nextInputIDAfterEdit(
      props.workspace.pendingStart,
      nextText,
      props.workspace.taskMaterials,
      props.workspace.pendingStart?.build ? selectedBuildAssets() : undefined,
    )
    props.setTaskInput(nextText, [...props.workspace.taskMaterials], nextPending)
  }

  function addPathMaterial() {
    const cleaned = state.materialPath.trim()

    if (!cleaned) return
    const name = cleaned.replaceAll("\\", "/").split("/").at(-1) ?? cleaned
    const next: TaskMaterial[] = [
      ...props.workspace.taskMaterials,
      {
        id: `mat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        kind: "file",
        path: cleaned,
        name,
        mime: "text/plain",
      },
    ]
    const nextPending = nextInputIDAfterEdit(props.workspace.pendingStart, props.workspace.taskText, next)
    props.setTaskInput(props.workspace.taskText, next, nextPending)
    setState("materialPath", "")
  }

  async function attachUploadedFiles(files: FileList | null) {
    const client = props.owner.client
    const connection = props.owner.connection
    const directory = props.owner.directory
    if (!files?.length || !ready() || busy() || !client || !connection || !directory) return
    const selected = Array.from(files)
    const signal = lifetime.uploadAbort.signal
    setState("error", "")
    for (const file of selected) {
      if (!ready() || signal.aborted) return
      setState("uploading", file.name)
      try {
        const image = file.type.startsWith("image/")
        const path = image
          ? file.name
          : await uploadAttachment(client, { ...connection.http }, { directory }, file, () => {}, signal)
        const dataUrl = image
          ? await new Promise<string>((resolve, reject) => {
              const reader = new FileReader()
              const abort = () => reader.abort()
              signal.addEventListener("abort", abort, { once: true })
              reader.onloadend = () => signal.removeEventListener("abort", abort)
              reader.onload = () => resolve(String(reader.result))
              reader.onerror = () => reject(reader.error)
              reader.onabort = () => reject(new DOMException("Upload aborted", "AbortError"))
              reader.readAsDataURL(file)
            })
          : undefined
        if (!ready() || signal.aborted) return
        const next: TaskMaterial[] = [
          ...props.workspace.taskMaterials,
          {
            id: uuid(),
            kind: image ? "image" : "file",
            path,
            name: file.name,
            mime: file.type || "application/octet-stream",
            ...(dataUrl ? { dataUrl } : {}),
          },
        ]
        props.setTaskInput(
          props.workspace.taskText,
          next,
          nextInputIDAfterEdit(props.workspace.pendingStart, props.workspace.taskText, next),
        )
      } catch (error) {
        if (!current() || signal.aborted) return
        setState("error", errorMessage(error, language.t("prompt.toast.uploadFailed.title")))
      } finally {
        if (current()) setState("uploading", "")
      }
    }
  }

  function removeMaterial(id: string) {
    const next = props.workspace.taskMaterials.filter((item) => item.id !== id)
    const nextPending = nextInputIDAfterEdit(props.workspace.pendingStart, props.workspace.taskText, next)
    props.setTaskInput(props.workspace.taskText, next, nextPending)
  }

  async function previewSelection() {
    const client = props.owner.client
    const directory = props.owner.directory
    const selected = props.workspace.selectedUse

    if (!ready() || !client || !directory || busy()) return
    cancelPreview()
    const revision = lifetime.previewRevision
    setState({ progress: { type: "previewing" }, error: "" })

    try {
      let profileInfo = state.selectedProfile

      if (selected.kind === "profile") {
        profileInfo = await client["custom-profile"].content(
          { directory, path: selected.path },
          { signal: lifetime.previewAbort.signal },
        )

        if (!current() || revision !== lifetime.previewRevision) return
        setState("selectedProfile", profileInfo)
      }

      const payload =
        selected.kind === "profile" && profileInfo
          ? {
              source: "profile" as const,
              profilePath: profileInfo.relativePath,
              profileRevision: profileInfo.revision,
            }
          : {
              source: "temporary" as const,
              root: new Composition.BuiltinRoot({
                source: "builtin",
                id: selected.kind === "builtin" ? selected.id : "build",
              }),
              agents: [],
              bindings: {},
              presentation: "native" as const,
              requestedCapabilities: [],
            }

      const plan = await client["custom-composition"].plan(
        { directory, payload: { ...payload, ...(props.model() ? { model: props.model() } : {}) } },
        { signal: lifetime.previewAbort.signal },
      )

      if (!current() || revision !== lifetime.previewRevision) return
      setState("progress", { type: "preview", plan })
    } catch (error) {
      if (!current() || revision !== lifetime.previewRevision) return
      setState({ progress: { type: "idle" }, error: errorMessage(error, language.t("home.custom.error.preview")) })
    }
  }

  async function openCreated(session: SessionInfo) {
    const context = props.owner.context
    const connection = props.owner.connection
    const revision = lifetime.previewRevision
    const signal = lifetime.previewAbort.signal

    if (!context || !connection || !current()) return
    setState({ progress: { type: "created", session, opening: true }, error: "" })

    try {
      context.data.session.invalidate(session.id)
      // A readback is advisory here: the server may publish this new Session's own events while the read is in
      // flight, which invalidates the request and makes `readback` return nothing even though the read succeeded.
      // The confirmed Session is already in the store, so fall back to it rather than reporting a failed open.
      const canonical = (await context.data.session.readback(session.id)) ?? context.data.session.get(session.id)

      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return

      if (!canonical) throw new Error(language.t("home.custom.error.readback"))
      props.setPendingStart(undefined)
      setState("progress", { type: "idle" })
      props.home.project.openProjectSession(connection, canonical.location.directory, canonical)
    } catch (error) {
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      const pending = props.workspace.pendingStart
      if (pending) props.setPendingStart({ ...pending, stage: "created_open_failed", createdSessionID: session.id })
      setState({
        progress: { type: "created", session, opening: false },
        error: errorMessage(error, language.t("home.custom.error.readback")),
      })
    }
  }

  async function admitFirstPrompt(session: SessionInfo, confirmation: PendingTaskStart) {
    const context = props.owner.context
    const directory = props.owner.directory
    if (!context || !directory || !current()) return
    const revision = lifetime.previewRevision
    const signal = lifetime.previewAbort.signal
    setState({ progress: { type: "admitting", session, confirmation }, error: "" })
    const pending = { ...confirmation, stage: "admitting" as const, createdSessionID: session.id }
    props.setPendingStart(pending)
    try {
      await props.flush()
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      if (!ready()) {
        setState("progress", { type: "admit-unknown", session, confirmation: pending })
        return
      }
      await context.data.session.prompt(
        buildFirstPromptPayload({
          sessionID: session.id,
          firstInputID: pending.firstInputID,
          directory,
          text: pending.text,
          materials: pending.materials,
          ...(pending.build ? { selectedBuildAssets: pending.build.selectedAssets ?? [] } : {}),
        }),
      )
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      props.setTaskInput("", [], { ...pending, stage: "admitted" }, pending.build ? [] : undefined)
      if (pending.build) setState({ buildAssetPickerOpen: false, buildAssetOptions: [] })
      await openCreated(session)
    } catch (error) {
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      props.setPendingStart({ ...pending, stage: "admit_unknown" })
      setState({
        progress: { type: "admit-unknown", session, confirmation: pending },
        error: errorMessage(error, language.t("home.custom.use.admitUnknown")),
      })
    }
  }

  async function startConfirmed() {
    const plan = previewPlan()

    if (state.progress.type !== "preview" || !plan?.valid || !ready()) return
    const pending: PendingTaskStart = {
      ...preparePendingTaskStart(undefined, props.workspace.taskText, props.workspace.taskMaterials),
      composition: Schema.decodeUnknownSync(Composition.CompositionInput)(plan.input),
      expectedPlanDigest: Schema.decodeUnknownSync(Composition.Digest)(plan.digest),
      ...(plan.adoption === undefined ? {} : { adoptionToken: plan.adoption.token }),
      ...(props.model() ? { model: Schema.decodeUnknownSync(Model.Selection)(props.model()) } : {}),
    }
    props.setPendingStart(pending)
    await executeStart(pending)
  }

  async function executeStart(confirmation: PendingTaskStart) {
    const client = props.owner.client
    const context = props.owner.context
    const directory = props.owner.directory

    if (
      !ready() ||
      !client ||
      !context ||
      !directory ||
      busy() ||
      !confirmation.composition ||
      !confirmation.expectedPlanDigest
    )
      return
    const revision = lifetime.previewRevision
    const signal = lifetime.previewAbort.signal
    setState({ progress: { type: "confirming", confirmation, pending: true }, error: "" })
    try {
      await props.flush()
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      if (!ready()) {
        setState("progress", { type: "confirming", confirmation, pending: false })
        return
      }
      const payload = {
        sessionID: confirmation.sessionID,
        composition: confirmation.composition,
        expectedPlanDigest: confirmation.expectedPlanDigest,
        // The Server issued this confirmation for exactly this plan and target; carrying it back is what makes the
        // adoption a confirmed one.
        ...(confirmation.adoptionToken === undefined ? {} : { adoption: { token: confirmation.adoptionToken } }),
      }
      const response = await client["custom-composition"].adopt(
        {
          directory,
          payload: confirmation.model ? { ...payload, model: confirmation.model } : payload,
        },
        { signal },
      )

      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      // Creation ACK recorded: never repeat `start` if prompt admission or open readback fails.
      context.data.session.remember(response.session)
      props.setPendingStart({
        ...confirmation,
        createdSessionID: response.session.id,
        stage: confirmation.text.trim().length > 0 || confirmation.materials.length > 0 ? "admitting" : "admitted",
      })

      if (confirmation.text.trim().length > 0 || confirmation.materials.length > 0) {
        await admitFirstPrompt(response.session, confirmation)

        return
      }

      await openCreated(response.session)
    } catch (error) {
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return

      if (
        isCompositionResolveError(error) ||
        (isInvalidRequestError(error) &&
          error.field === "model" &&
          (error.kind === "meta_model_missing" ||
            error.kind === "meta_model_unavailable" ||
            error.kind === "meta_model_invalid"))
      ) {
        props.setPendingStart(undefined)
        setState({
          progress: { type: "idle" },
          error: isCompositionResolveError(error)
            ? error.diagnostics?.map((item) => item.message).join("\n") || error.message
            : errorMessage(error, language.t("home.custom.error.rejected")),
        })

        return
      }

      setState({
        progress: { type: "confirming", confirmation, pending: false },
        error: errorMessage(error, language.t("home.custom.error.create")),
      })
    }
  }

  function editSelectedInCompose() {
    const selected = props.workspace.selectedUse

    if (selected.kind === "profile" && state.selectedProfile) {
      props.openCompose(composeDraftFromProfile(state.selectedProfile))

      return
    }

    if (selected.kind === "builtin") {
      props.openCompose(initialComposeDraft(selected.id))

      return
    }

    props.openCompose()
  }

  function discussInChat() {
    const selected = props.workspace.selectedUse
    const composition =
      selected.kind === "builtin"
        ? initialComposeDraft(selected.id)
        : state.selectedProfile
          ? composeDraftFromProfile(state.selectedProfile)
          : undefined
    if (!props.owner.directory || !composition) return
    const target =
      selected.kind === "profile"
        ? (state.selectedProfile?.name ?? selected.path)
        : language.t(`home.custom.root.${selected.id}`)
    const task = props.workspace.taskText.trim() || language.t("home.custom.use.discussionPlaceholder")
    props.openChatDraft(
      language.t("home.custom.use.chatDraftPrompt", {
        target,
        task,
        context: customCompositionChatContext(composition, props.owner.directory ?? ""),
      }),
    )
  }

  const isDefiniteBuildCreateRejection = (error: unknown) => {
    if (
      isInvalidRequestError(error) ||
      isLocationNotFoundError(error) ||
      isAgentNotFoundError(error) ||
      isUnauthorizedError(error)
    ) {
      return true
    }
    return (
      error instanceof Error &&
      (error.name === "InvalidRequestError" ||
        error.name === "LocationNotFoundError" ||
        error.name === "AgentNotFoundError" ||
        error.name === "UnauthorizedError")
    )
  }

  async function executeBuild(confirmation: PendingTaskStart) {
    const context = props.owner.context
    const directory = props.owner.directory
    if (!ready() || !context || !directory || busy() || !confirmation.build) return

    const revision = lifetime.previewRevision
    const signal = lifetime.previewAbort.signal
    setState({ progress: { type: "building" }, error: "" })

    try {
      await props.flush()
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      if (!ready()) {
        setState("progress", { type: "idle" })
        return
      }
      const created = context.data.session.create({
        id: confirmation.sessionID,
        mode: "chat",
        agent: "meta",
        ...(confirmation.model ? { model: confirmation.model } : {}),
        location: { directory: confirmation.build.directory },
      })
      await created.request
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      const session =
        context.data.session.get(confirmation.sessionID) ??
        (await context.data.session.readback(confirmation.sessionID))
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      if (!session) throw new Error(language.t("home.custom.error.create"))
      const admittedPending: PendingTaskStart = { ...confirmation, createdSessionID: session.id, stage: "admitting" }
      props.setPendingStart(admittedPending)
      await admitFirstPrompt(session, admittedPending)
    } catch (error) {
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      if (isDefiniteBuildCreateRejection(error)) {
        props.setPendingStart(undefined)
        setState({
          progress: { type: "idle" },
          error: errorMessage(error, language.t("home.custom.error.rejected")),
        })
        return
      }
      setState({
        progress: { type: "idle" },
        error: errorMessage(error, language.t("home.custom.error.create")),
      })
    }
  }

  function canRecoverPending(openOnly = false) {
    const pending = props.workspace.pendingStart
    if (!pending || !ready() || busy()) return false
    if (openOnly || pending.stage === "admitted" || pending.stage === "created_open_failed") return true
    return !pending.build || !!pending.build.goal
  }

  function canSendAndBuild() {
    if (!workshopAvailable()) return false
    const pending = props.workspace.pendingStart
    if (pending) return pending.stage === "creating" && !!pending.build && canRecoverPending()
    return (
      ready() &&
      !busy() &&
      !!props.workspace.taskText.trim() &&
      (props.workspace.selectedUse.kind !== "profile" || !!state.selectedProfile)
    )
  }

  async function sendAndBuild() {
    if (!canSendAndBuild()) return
    const existing = props.workspace.pendingStart
    if (existing) {
      // Only explicit edits change this request; the source Profile may have changed or disappeared.
      cancelPreview()
      await executeBuild(existing)
      return
    }

    const directory = props.owner.directory
    const selected = props.workspace.selectedUse
    const composition =
      selected.kind === "builtin"
        ? initialComposeDraft(selected.id)
        : state.selectedProfile
          ? composeDraftFromProfile(state.selectedProfile)
          : undefined
    if (!props.owner.context || !directory || !composition) return
    const selectedAssets = selectedBuildAssets()
    const target =
      selected.kind === "profile"
        ? (state.selectedProfile?.name ?? selected.path)
        : language.t(`home.custom.root.${selected.id}`)
    const compositionContext = customCompositionChatContext(composition, directory)
    const model = effectiveModel()
    const pending = preparePendingBuildStart({
      target,
      directory,
      goal: props.workspace.taskText,
      compositionContext,
      selectedAssets,
      materials: props.workspace.taskMaterials,
      ...(model ? { model: Schema.decodeUnknownSync(Model.Selection)(model) } : {}),
    })

    cancelPreview()
    props.setPendingStart(pending)
    await executeBuild(pending)
  }

  const selectedLabel = () => {
    const selected = props.workspace.selectedUse

    if (selected.kind === "builtin") return language.t(`home.custom.root.${selected.id}`)

    return (
      state.selectedProfile?.name ??
      state.profiles.find((item) => item.relativePath === selected.path)?.name ??
      selected.path
    )
  }

  async function recoverPending(openOnly = false) {
    const pending = props.workspace.pendingStart
    const context = props.owner.context
    if (!pending || !context || !canRecoverPending(openOnly)) return
    if (pending.stage === "creating" && pending.composition && !pending.createdSessionID) {
      await executeStart(pending)
      return
    }
    if (pending.stage === "creating" && pending.build && !pending.createdSessionID) {
      await executeBuild(pending)
      return
    }
    const revision = lifetime.previewRevision
    const signal = lifetime.previewAbort.signal
    setState({ recovering: true, error: "" })
    try {
      const sessionID = pending.createdSessionID ?? pending.sessionID
      context.data.session.invalidate(sessionID)
      const session = (await context.data.session.readback(sessionID)) ?? context.data.session.get(sessionID)
      if (!current() || signal.aborted || revision !== lifetime.previewRevision) return
      if (!session) throw new Error(language.t("home.custom.error.readback"))
      setState("recovering", false)
      if (
        !openOnly &&
        (pending.stage === "admitting" || pending.stage === "admit_unknown" || pending.stage === "creating")
      ) {
        await admitFirstPrompt(session, pending)
        return
      }
      await openCreated(session)
    } catch (error) {
      if (current() && !signal.aborted && revision === lifetime.previewRevision)
        setState({ error: errorMessage(error, language.t("home.custom.error.readback")), recovering: false })
    }
  }

  return (
    <section role="region" aria-label={language.t("home.custom.use.title")} data-component="custom-use-home">
      <div class="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div class="flex min-w-0 flex-col gap-0.5">
          <h2 class="text-[14px] font-medium leading-[var(--line-height-base)]">
            {language.t("home.custom.use.title")}
          </h2>
          <p class="text-v2-text-text-muted">{language.t("home.custom.use.description")}</p>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <Button type="button" size="small" variant="outline" onClick={props.openAssets}>
            {language.t("home.custom.tabs.assets")}
          </Button>
          <Button
            type="button"
            size="small"
            variant="outline"
            onClick={() => props.openCompose(initialComposeDraft("build"))}
          >
            {language.t("home.custom.use.newInCompose")}
          </Button>
        </div>
      </div>

      <Show when={!props.owner.directory}>
        <p role="status" data-slot="custom-alert" class="text-v2-text-text-muted">
          {language.t("home.custom.project.required")}
        </p>
      </Show>
      <Show when={!connected()}>
        <p role="status" data-slot="custom-alert" class="text-v2-text-text-muted">
          {language.t("home.custom.connection.required")}
        </p>
      </Show>

      <div data-component="custom-use-layout">
        <div data-slot="custom-use-main">
          {/* Primary Hero: Build / Task Instructions, Materials, Model & Actions */}
          <div data-component="custom-hero-composer">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label for="custom-use-task-input" class="font-medium">
                {language.t("home.custom.use.taskLabel")} · <bdi>{selectedLabel()}</bdi>
              </label>
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-[12px] text-v2-text-text-muted">{language.t("home.custom.model.label")}</span>
                <Select
                  aria-label={language.t("home.custom.model.label")}
                  options={modelOptions()}
                  value={(option) => option.key}
                  label={(option) => option.label}
                  optionDisabled={(option) => !!option.unavailable}
                  current={modelOptions().find(
                    (option) =>
                      option.key === (effectiveModel() ? selectionKey(fromSelection(effectiveModel()!)) : "default"),
                  )}
                  disabled={!ready() || busy() || props.modelsLoading() || Boolean(props.workspace.pendingStart)}
                  onSelect={(option) => {
                    if (!option) return
                    cancelPreview()
                    props.onSelectModel(option.model)
                  }}
                />
              </div>
            </div>

            <Show when={props.modelError()}>
              <div role="alert" class="flex flex-wrap items-center gap-2 text-[12px]">
                <span>{props.modelError()}</span>
                <Button type="button" size="small" variant="ghost" onClick={props.onRetryModels}>
                  {language.t("home.custom.model.retry")}
                </Button>
              </div>
            </Show>

            <textarea
              id="custom-use-task-input"
              data-slot="custom-textarea"
              aria-label={language.t("home.custom.use.taskLabel")}
              placeholder={language.t("home.custom.use.taskPlaceholder")}
              disabled={busy()}
              value={props.workspace.taskText}
              onInput={(event) => updateTaskText(event.currentTarget.value)}
            />

            {/* Materials & Attachments */}
            <div class="flex min-w-0 flex-col gap-1.5">
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <input
                  type="text"
                  data-slot="custom-input"
                  class="min-w-[160px] flex-1"
                  aria-label={language.t("home.custom.use.materialsTitle")}
                  placeholder={language.t("home.custom.use.materialPathPlaceholder")}
                  disabled={busy()}
                  value={state.materialPath}
                  onInput={(event) => setState("materialPath", event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return
                    event.preventDefault()
                    addPathMaterial()
                  }}
                />
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  disabled={busy() || !state.materialPath.trim()}
                  onClick={addPathMaterial}
                >
                  {language.t("home.custom.use.materialAdd")}
                </Button>
                <label class="inline-flex cursor-pointer items-center gap-1 rounded-[4px] border border-v2-border-border-base px-2 py-1 text-[12px] hover:bg-v2-background-bg-layer-01">
                  <Icon name="paperclip" size="small" />
                  <span>{language.t("home.custom.use.materialUpload")}</span>
                  <input
                    type="file"
                    class="sr-only"
                    multiple
                    disabled={busy()}
                    onChange={(event) => {
                      attachUploadedFiles(event.currentTarget.files)
                      event.currentTarget.value = ""
                    }}
                  />
                </label>
              </div>
              <Show when={props.workspace.taskMaterials.length > 0}>
                <div class="flex flex-wrap gap-1.5">
                  <For each={props.workspace.taskMaterials}>
                    {(item) => (
                      <span data-slot="custom-chip">
                        <Icon name={item.kind === "image" ? "photo" : "file"} size="small" />
                        <bdi class="max-w-[200px] truncate" title={item.path}>
                          {item.name}
                        </bdi>
                        <button
                          type="button"
                          class="text-v2-text-text-muted hover:text-v2-text-text-base"
                          aria-label={language.t("home.custom.use.materialRemove", { name: item.name })}
                          disabled={busy()}
                          onClick={() => removeMaterial(item.id)}
                        >
                          ×
                        </button>
                      </span>
                    )}
                  </For>
                </div>
              </Show>

              {/* Optional Existing-Asset Reference Picker for Send & build */}
              <Show when={workshopAvailable()}>
                <div
                  class="flex min-w-0 flex-col gap-1.5"
                  onKeyDown={(event) => {
                    if (event.key !== "Escape" || !state.buildAssetPickerOpen) return
                    event.preventDefault()
                    closeBuildAssetPicker(true)
                  }}
                >
                  <div class="flex flex-wrap items-center gap-1.5">
                    <Button
                      ref={(element: HTMLButtonElement) => (lifetime.assetPickerTrigger = element)}
                      data-action="custom-toggle-build-assets"
                      type="button"
                      size="small"
                      variant="ghost"
                      disabled={!ready() || busy()}
                      aria-expanded={state.buildAssetPickerOpen}
                      onClick={toggleBuildAssetPicker}
                    >
                      {language.t("home.custom.use.referenceAssets")}
                      <Show when={selectedBuildAssets().length > 0}>
                        <span> ({selectedBuildAssets().length})</span>
                      </Show>
                    </Button>
                    <For each={selectedBuildAssets()}>
                      {(item) => (
                        <span data-slot="custom-chip" data-build-asset-chip={item.relativePath}>
                          <span>{item.kind}</span>
                          <bdi class="max-w-[200px] truncate" title={item.relativePath}>
                            {item.relativePath}
                          </bdi>
                          <button
                            type="button"
                            class="text-v2-text-text-muted hover:text-v2-text-text-base"
                            aria-label={language.t("home.custom.use.referenceAssetRemove", { name: item.relativePath })}
                            disabled={busy()}
                            onClick={() => toggleBuildAsset(item)}
                          >
                            ×
                          </button>
                        </span>
                      )}
                    </For>
                  </div>

                  <Show when={state.buildAssetPickerOpen}>
                    <div
                      role="region"
                      aria-label={language.t("home.custom.use.assetsDrawerTitle")}
                      data-component="custom-build-asset-picker"
                      class="flex min-w-0 flex-col gap-2 rounded-[6px] border border-v2-border-border-base p-2.5 text-[12px]"
                    >
                      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-v2-border-border-base pb-1.5">
                        <strong class="font-medium">{language.t("home.custom.use.assetsDrawerTitle")}</strong>
                        <div class="flex flex-wrap items-center gap-1.5">
                          <Button type="button" size="small" variant="ghost" onClick={props.openAssets}>
                            {language.t("home.custom.use.assetsDrawerOpenFull")}
                          </Button>
                          <Button
                            type="button"
                            size="small"
                            variant="ghost"
                            onClick={() => closeBuildAssetPicker(true)}
                          >
                            {language.t("home.custom.use.assetsDrawerClose")}
                          </Button>
                        </div>
                      </div>
                      <div class="flex flex-wrap items-center gap-1.5">
                        <For each={visibleBuildAssetKinds()}>
                          {(kind) => (
                            <Button
                              type="button"
                              size="small"
                              variant={state.buildAssetKind === kind ? "contrast" : "ghost"}
                              aria-pressed={state.buildAssetKind === kind}
                              onClick={() => selectBuildAssetKind(kind)}
                            >
                              {language.t(`home.custom.assets.kind.${kind}`)}
                            </Button>
                          )}
                        </For>
                        <Show
                          when={
                            buildAssetAvailable(state.buildAssetKind) &&
                            (state.buildAssetKind === "skill" ||
                              state.buildAssetKind === "prompt" ||
                              state.buildAssetKind === "command")
                          }
                        >
                          <For each={["project", "location", "global"] as const}>
                            {(scope) => (
                              <Button
                                type="button"
                                size="small"
                                variant={state.buildAssetScope === scope ? "outline" : "ghost"}
                                aria-pressed={state.buildAssetScope === scope}
                                onClick={() => selectBuildAssetScope(scope)}
                              >
                                {language.t(`home.custom.assets.scope.${scope}`)}
                              </Button>
                            )}
                          </For>
                        </Show>
                      </div>
                      <Show when={state.buildAssetsLoading}>
                        <p role="status" class="text-v2-text-text-muted">
                          {language.t("home.custom.assets.loading")}
                        </p>
                      </Show>
                      <Show when={state.buildAssetsError}>
                        <p role="alert">{state.buildAssetsError}</p>
                      </Show>
                      <Show
                        when={
                          !state.buildAssetsLoading && !state.buildAssetsError && state.buildAssetOptions.length === 0
                        }
                      >
                        <p class="text-v2-text-text-muted">{language.t("home.custom.assets.empty")}</p>
                      </Show>
                      <Show when={!state.buildAssetsLoading && state.buildAssetOptions.length > 0}>
                        <div class="flex flex-wrap gap-1.5">
                          <For each={state.buildAssetOptions}>
                            {(option) => {
                              const selected = () =>
                                selectedBuildAssets().some((item) => buildAssetKey(item) === option.key)
                              return (
                                <Button
                                  type="button"
                                  size="small"
                                  data-slot="custom-build-asset-option"
                                  variant={selected() ? "contrast" : "outline"}
                                  aria-pressed={selected()}
                                  onClick={() => toggleBuildAsset(option.ref)}
                                >
                                  {option.label} ({option.path})
                                </Button>
                              )
                            }}
                          </For>
                        </div>
                      </Show>
                    </div>
                  </Show>
                </div>
              </Show>
            </div>

            {/* Preview Plan Output */}
            <Show when={previewPlan()}>
              {(plan) => (
                <div
                  data-slot="custom-alert"
                  class="flex min-w-0 flex-col gap-2"
                  aria-label={language.t("home.custom.preview.title")}
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <h3 class="font-medium">{language.t("home.custom.preview.title")}</h3>
                    <code class="text-[11px] text-v2-text-text-muted">{plan().digest.slice(0, 12)}</code>
                  </div>
                  <dl class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                    <dt class="text-v2-text-text-muted">{language.t("home.custom.root.label")}</dt>
                    <dd>{plan().orchestrator?.name ?? selectedLabel()}</dd>
                    <dt class="text-v2-text-text-muted">{language.t("home.custom.model.label")}</dt>
                    <dd class="break-words">{modelLabel()}</dd>
                    <dt class="text-v2-text-text-muted">{language.t("home.custom.permissions.title")}</dt>
                    <dd class="text-v2-text-text-muted">{language.t("home.custom.permissions.live")}</dd>
                  </dl>
                  <For each={plan().diagnostics}>
                    {(diagnostic) => (
                      <p
                        role={
                          diagnostic.severity === "blocking" || diagnostic.severity === "error" ? "alert" : "status"
                        }
                      >
                        {diagnostic.message}
                      </p>
                    )}
                  </For>
                </div>
              )}
            </Show>

            <Show when={state.error}>
              <p role="alert" data-slot="custom-alert">
                {state.error}
              </p>
            </Show>

            {/* Primary & Secondary Action Bar */}
            <div data-slot="custom-task-actions" class="flex flex-wrap items-center gap-2">
              <Show
                when={
                  (state.progress.type === "idle" && !props.workspace.pendingStart) ||
                  state.progress.type === "previewing"
                }
              >
                <Button
                  type="button"
                  size="small"
                  variant="contrast"
                  disabled={!ready() || busy() || state.profileLoading}
                  onClick={() => void previewSelection()}
                >
                  {language.t(
                    state.progress.type === "previewing" ? "home.custom.preview.loading" : "home.custom.use.startTask",
                  )}
                </Button>
              </Show>

              <Show when={state.progress.type === "preview"}>
                <Button
                  type="button"
                  size="small"
                  variant="contrast"
                  disabled={!ready() || !previewPlan()?.valid || busy()}
                  onClick={() => void startConfirmed()}
                >
                  {language.t(hasTaskContent() ? "home.custom.use.confirmStart" : "home.custom.use.startEmpty")}
                </Button>
                <Button type="button" size="small" variant="ghost" onClick={cancelPreview}>
                  {language.t("common.cancel")}
                </Button>
              </Show>

              <Show when={state.progress.type === "confirming" ? state.progress : undefined}>
                {(confirming) => (
                  <Show
                    when={confirming().pending}
                    fallback={
                      <Button
                        type="button"
                        size="small"
                        variant="contrast"
                        disabled={!ready()}
                        onClick={() => void recoverPending()}
                      >
                        {language.t("home.custom.retryConfirmation")}
                      </Button>
                    }
                  >
                    <span role="status" class="text-v2-text-text-muted">
                      {language.t("home.custom.creating")}
                    </span>
                  </Show>
                )}
              </Show>

              <Show when={state.progress.type === "building"}>
                <span role="status" class="text-v2-text-text-muted">
                  {language.t("home.custom.use.building")}
                </span>
              </Show>

              <Show when={state.progress.type === "admitting"}>
                <span role="status" class="text-v2-text-text-muted">
                  {language.t("home.custom.use.admitting")}
                </span>
              </Show>

              <Show when={state.progress.type === "admit-unknown"}>
                <>
                  <Button
                    type="button"
                    size="small"
                    variant="contrast"
                    disabled={!canRecoverPending()}
                    onClick={() => void recoverPending()}
                  >
                    {language.t("home.custom.use.retryAdmit")}
                  </Button>
                  <Button
                    type="button"
                    size="small"
                    variant="outline"
                    disabled={!canRecoverPending(true)}
                    onClick={() => void recoverPending(true)}
                  >
                    {language.t("home.custom.use.openWithoutRetry")}
                  </Button>
                </>
              </Show>

              <Show when={state.progress.type === "created" ? state.progress : undefined}>
                {(created) => (
                  <Button
                    type="button"
                    size="small"
                    variant="contrast"
                    disabled={!ready() || created().opening}
                    onClick={() => void openCreated(created().session)}
                  >
                    {language.t(created().opening ? "home.custom.opening" : "home.custom.open")}
                  </Button>
                )}
              </Show>

              <Show when={state.progress.type === "idle" && props.workspace.pendingStart}>
                {(pending) => (
                  <Button
                    type="button"
                    size="small"
                    variant="contrast"
                    disabled={!canRecoverPending()}
                    onClick={() => void recoverPending()}
                  >
                    {language.t(
                      pending().stage === "creating"
                        ? "home.custom.retryConfirmation"
                        : pending().stage === "admitting" || pending().stage === "admit_unknown"
                          ? "home.custom.use.retryAdmit"
                          : "home.custom.open",
                    )}
                  </Button>
                )}
              </Show>
              <Show when={state.recovering}>
                <span role="status">{language.t("home.custom.use.recovering")}</span>
              </Show>
              <Show when={state.uploading}>
                <span role="status">{language.t("home.custom.use.uploading", { filename: state.uploading })}</span>
              </Show>

              <Show when={workshopAvailable()}>
                <Button
                  data-action="custom-send-build"
                  type="button"
                  size="small"
                  variant="outline"
                  disabled={!canSendAndBuild()}
                  onClick={() => void sendAndBuild()}
                >
                  {language.t("home.custom.use.sendAndBuild")}
                </Button>
              </Show>

              <Button
                type="button"
                size="small"
                variant="ghost"
                disabled={
                  !props.owner.directory || (props.workspace.selectedUse.kind === "profile" && !state.selectedProfile)
                }
                onClick={discussInChat}
              >
                {language.t("home.custom.use.discussChat")}
              </Button>

              <Button
                type="button"
                size="small"
                variant="ghost"
                disabled
                title={language.t("home.custom.use.workUnavailableHint")}
              >
                {language.t("home.custom.use.workUnavailable")}
              </Button>
            </div>

            <p class="text-[12px] text-v2-text-text-muted">{language.t("home.custom.use.workUnavailableHint")}</p>
          </div>

          <section data-component="custom-team-catalog" aria-label={language.t("home.custom.use.catalogTitle")}>
            <div data-slot="custom-catalog-heading">
              <h3>{language.t("home.custom.use.catalogTitle")}</h3>
              <span>
                {language.plural("home.custom.use.catalogCount", state.profiles.length + BUILTIN_ROOTS.length)}
              </span>
            </div>
            <div data-slot="custom-catalog-controls">
              <input
                type="search"
                data-slot="custom-input"
                aria-label={language.t("home.custom.use.search")}
                placeholder={language.t("home.custom.use.search")}
                value={state.search}
                onInput={(event) => setState("search", event.currentTarget.value)}
              />
              <Button
                type="button"
                size="small"
                variant="ghost"
                disabled={!ready() || state.listing}
                onClick={() => void loadProfiles()}
              >
                {language.t(state.listing ? "home.custom.profile.loading" : "home.custom.profile.reload")}
              </Button>
              <div role="group" aria-label={language.t("home.custom.use.search")} data-slot="custom-catalog-filters">
                <For each={["all", "team", "solo", "profiles", "builtin"] as const}>
                  {(kind) => (
                    <Button
                      type="button"
                      size="small"
                      variant={state.filter === kind ? "neutral" : "ghost"}
                      aria-pressed={state.filter === kind}
                      onClick={() => setState("filter", kind)}
                    >
                      {language.t(`home.custom.use.filter.${kind}`)}
                    </Button>
                  )}
                </For>
              </div>
            </div>
            <Show when={state.filter !== "builtin"}>
              <h4 data-slot="custom-catalog-section">{language.t("home.custom.use.profilesTitle")}</h4>
              <Show when={state.listError}>
                <p role="alert" data-slot="custom-alert">
                  {state.listError}
                </p>
              </Show>
              <Show
                when={filteredProfiles().length > 0}
                fallback={
                  <div data-slot="custom-catalog-empty" role="status">
                    <Icon name="branch" size="large" />
                    <p>
                      {language.t(
                        !props.owner.directory
                          ? "home.custom.use.projectEmpty"
                          : !connected()
                            ? "home.custom.connection.required"
                            : state.listing
                              ? "home.custom.profile.loading"
                              : state.listError
                                ? "home.custom.profile.error.list"
                                : state.search || state.filter === "solo" || state.filter === "team"
                                  ? "home.custom.use.noMatches"
                                  : "home.custom.use.profilesEmpty",
                      )}
                    </p>
                    <Button
                      type="button"
                      size="small"
                      variant="outline"
                      onClick={() => props.openCompose(initialComposeDraft("build"))}
                    >
                      {language.t("home.custom.compose.newBuiltin")}
                    </Button>
                  </div>
                }
              >
                <div data-slot="custom-team-grid">
                  <For each={filteredProfiles()}>
                    {(profile) => {
                      const selected = () =>
                        props.workspace.selectedUse.kind === "profile" &&
                        props.workspace.selectedUse.path === profile.relativePath
                      const info = () => cardInfo(profile)
                      return (
                        <article
                          data-component="custom-team-card"
                          data-selected={selected()}
                          ref={(element) => {
                            visibleCards.set(element, profile)
                            observer.observe(element)
                            onCleanup(() => {
                              observer.unobserve(element)
                              visibleCards.delete(element)
                            })
                          }}
                        >
                          <button
                            type="button"
                            data-slot="custom-team-select"
                            aria-pressed={selected()}
                            disabled={busy() || targetLocked()}
                            onClick={() => selectTarget({ kind: "profile", path: profile.relativePath })}
                          >
                            <div data-slot="custom-team-heading">
                              <span data-slot="custom-team-icon">
                                <Icon name="branch" />
                              </span>
                              <strong>
                                <bdi>{profile.name}</bdi>
                              </strong>
                            </div>
                            <span
                              data-slot="custom-team-status"
                              data-tone={selected() && state.health ? state.health.status : "neutral"}
                            >
                              {language.t(
                                selected() && state.health
                                  ? `home.custom.use.status.${state.health.status}`
                                  : "home.custom.use.status.unchecked",
                              )}
                            </span>
                            <p data-slot="custom-team-description">
                              {profile.description || language.t("home.custom.use.descriptionEmpty")}
                            </p>
                            <Show
                              when={info()}
                              fallback={
                                <p data-slot="custom-team-capabilities">
                                  {language.t(
                                    state.profileCards[profile.relativePath]?.error
                                      ? "home.custom.use.detailsFailed"
                                      : "home.custom.use.detailsLoading",
                                  )}
                                </p>
                              }
                            >
                              {(value) => (
                                <div data-slot="custom-team-capabilities">
                                  <span>{language.t("home.custom.use.equipment", equipment(value()))}</span>
                                  <span>
                                    {value().profile.workflow?.relativePath ??
                                      language.t("home.custom.compose.workflowNone")}
                                  </span>
                                </div>
                              )}
                            </Show>
                          </button>
                          <div data-slot="custom-team-footer">
                            <span>
                              {selected()
                                ? language.t("home.custom.use.selected")
                                : info()
                                  ? language.t(
                                      info()!.profile.agents.length > 0
                                        ? "home.custom.use.filter.team"
                                        : "home.custom.use.filter.solo",
                                    )
                                  : language.t("home.custom.source.profile")}
                            </span>
                            <Show when={info()}>
                              {(value) => (
                                <span>
                                  {language.plural("home.custom.use.roles", value().profile.agents.length + 1)}
                                </span>
                              )}
                            </Show>
                            <Show
                              when={state.profileCards[profile.relativePath]?.error}
                              fallback={
                                <Button
                                  type="button"
                                  size="small"
                                  variant="ghost"
                                  disabled={busy() || (!selected() && targetLocked())}
                                  onClick={() => viewConfiguration({ kind: "profile", path: profile.relativePath })}
                                >
                                  {language.t("home.custom.use.viewConfig")}
                                </Button>
                              }
                            >
                              <Button
                                type="button"
                                size="small"
                                variant="ghost"
                                disabled={!ready()}
                                onClick={() => void loadCardDetail(profile)}
                              >
                                {language.t("home.custom.use.retryDetails")}
                              </Button>
                            </Show>
                          </div>
                        </article>
                      )
                    }}
                  </For>
                </div>
              </Show>
              <Show when={state.invalidProfiles.length > 0}>
                <details data-slot="custom-alert">
                  <summary>
                    {language.t("home.custom.use.invalidProfiles", { count: state.invalidProfiles.length })}
                  </summary>
                  <ul>
                    <For each={state.invalidProfiles}>
                      {(entry) => (
                        <li>
                          <code>{entry.relativePath}</code> · {entry.errorTag}
                        </li>
                      )}
                    </For>
                  </ul>
                </details>
              </Show>
            </Show>
            <Show when={filteredBuiltins().length > 0}>
              <h4 data-slot="custom-catalog-section">{language.t("home.custom.use.builtinTitle")}</h4>
              <div data-slot="custom-team-grid">
                <For each={filteredBuiltins()}>
                  {(id: BuiltinRootID) => {
                    const selected = () =>
                      props.workspace.selectedUse.kind === "builtin" && props.workspace.selectedUse.id === id
                    return (
                      <article data-component="custom-team-card" data-selected={selected()}>
                        <button
                          type="button"
                          data-slot="custom-team-select"
                          aria-pressed={selected()}
                          disabled={busy() || targetLocked()}
                          onClick={() => selectTarget({ kind: "builtin", id })}
                        >
                          <div data-slot="custom-team-heading">
                            <span data-slot="custom-team-icon">
                              <Icon name="branch" />
                            </span>
                            <strong>{language.t(`home.custom.root.${id}`)}</strong>
                          </div>
                          <span data-slot="custom-team-status" data-tone="neutral">
                            {language.t("home.custom.use.zeroAssets")}
                          </span>
                          <p data-slot="custom-team-description">{language.t(`home.custom.use.builtin.${id}.desc`)}</p>
                          <div data-slot="custom-team-capabilities">
                            <span>{language.t(`home.custom.use.capability.${id}`)}</span>
                          </div>
                        </button>
                        <div data-slot="custom-team-footer">
                          <span>
                            {language.t(selected() ? "home.custom.use.selected" : "home.custom.source.builtin")}
                          </span>
                          <span>{language.plural("home.custom.use.roles", 1)}</span>
                          <Button
                            type="button"
                            size="small"
                            variant="ghost"
                            disabled={busy() || (!selected() && targetLocked())}
                            onClick={() => viewConfiguration({ kind: "builtin", id })}
                          >
                            {language.t("home.custom.use.viewConfig")}
                          </Button>
                        </div>
                      </article>
                    )
                  }}
                </For>
              </div>
            </Show>
          </section>
        </div>
        <aside
          data-component="custom-composition-sidebar"
          aria-label={language.t("home.custom.use.summaryTitle")}
          tabindex="-1"
          ref={(element) => (lifetime.summaryElement = element)}
        >
          <div data-slot="custom-summary-header">
            <h3>{language.t("home.custom.use.summaryTitle")}</h3>
            <Button
              type="button"
              size="small"
              variant="outline"
              disabled={busy() || (props.workspace.selectedUse.kind === "profile" && !state.selectedProfile)}
              onClick={editSelectedInCompose}
            >
              {language.t("home.custom.use.editInCompose")}
            </Button>
          </div>
          <div data-slot="custom-summary-section">
            <h4>
              <bdi>{selectedLabel()}</bdi>
            </h4>
            <p>
              {props.workspace.selectedUse.kind === "builtin"
                ? language.t(`home.custom.use.builtin.${props.workspace.selectedUse.id}.desc`)
                : state.selectedProfile?.description}
            </p>
            <Show when={state.profileLoading}>
              <p role="status">{language.t("home.custom.profile.reading")}</p>
            </Show>
            <Show when={state.profileError}>
              <p role="alert">{state.profileError}</p>
            </Show>
            <Show when={props.workspace.selectedUse.kind === "profile"}>
              <Button
                type="button"
                size="small"
                variant="outline"
                disabled={!ready() || state.healthLoading}
                onClick={() => void checkHealth()}
              >
                {language.t(state.healthLoading ? "home.custom.use.checkingHealth" : "home.custom.use.checkHealth")}
              </Button>
            </Show>
            <Show when={state.health}>
              {(health) => (
                <div role="status" data-slot="custom-alert">
                  <p>
                    {language.t(
                      health().status === "healthy"
                        ? "home.custom.use.healthOk"
                        : health().status === "degraded"
                          ? "home.custom.use.healthDegraded"
                          : "home.custom.use.healthBroken",
                    )}
                  </p>
                  <For each={health().diagnostics}>{(item) => <p>{item.message}</p>}</For>
                </div>
              )}
            </Show>
            <Show when={state.healthError}>
              <p role="alert">{state.healthError}</p>
            </Show>
          </div>
          <Show
            when={props.workspace.selectedUse.kind === "builtin" || state.selectedProfile}
            fallback={
              <p data-slot="custom-summary-section" role="status">
                {language.t(
                  !props.owner.directory
                    ? "home.custom.project.required"
                    : state.profileError
                      ? "home.custom.use.detailsFailed"
                      : "home.custom.profile.reading",
                )}
              </p>
            }
          >
            <section data-slot="custom-summary-section" aria-label={language.t("home.custom.use.rolesTitle")}>
              <h4>{language.t("home.custom.use.rolesTitle")}</h4>
              <div data-slot="custom-summary-role">
                <Icon name="branch" />
                <div>
                  <strong>{language.t("home.custom.compose.roleOrchestrator")}</strong>
                  <p>
                    {previewPlan()?.orchestrator?.name ??
                      (state.selectedProfile?.profile.root?.source === "builtin"
                        ? language.t(`home.custom.root.${state.selectedProfile.profile.root.id}`)
                        : state.selectedProfile?.profile.root?.id) ??
                      (props.workspace.selectedUse.kind === "builtin"
                        ? selectedLabel()
                        : language.t("home.custom.root.meta"))}
                  </p>
                </div>
              </div>
              <For each={state.selectedProfile?.profile.agents ?? []}>
                {(agent) => (
                  <div data-slot="custom-summary-role">
                    <Icon name="branch" />
                    <div>
                      <bdi>
                        {previewPlan()?.agents?.find((member) => member.relativePath === agent.relativePath)?.name ??
                          agent.relativePath}
                      </bdi>
                      <p>{language.t("home.custom.use.member")}</p>
                    </div>
                  </div>
                )}
              </For>
            </section>
            <section data-slot="custom-summary-section" aria-label={language.t("home.custom.compose.bindingsTitle")}>
              <h4>{language.t("home.custom.compose.bindingsTitle")}</h4>
              <Show
                when={Object.keys(state.selectedProfile?.profile.bindings ?? {}).length > 0}
                fallback={<p>{language.t("home.custom.compose.bindingsEmpty")}</p>}
              >
                <For each={Object.entries(state.selectedProfile?.profile.bindings ?? {})}>
                  {([consumer, binding]) => (
                    <div data-slot="custom-summary-binding">
                      <strong>
                        {consumer === "orchestrator"
                          ? language.t("home.custom.compose.roleOrchestrator")
                          : (previewPlan()?.agents?.find(
                              (member) =>
                                (member.consumerKey ??
                                  Composition.consumerKeyForAgent(member.name, member.relativePath)) === consumer,
                            )?.name ?? consumer)}
                      </strong>
                      <div data-slot="custom-summary-equipment">
                        <For
                          each={[...(binding.prompts ?? []), ...(binding.skills ?? []), ...(binding.commands ?? [])]}
                        >
                          {(ref) => (
                            <span title={ref.relativePath}>
                              <bdi>{ref.relativePath.split(/[\\/]/).at(-1)}</bdi>
                            </span>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </For>
              </Show>
            </section>
            <section data-slot="custom-summary-section" aria-label={language.t("home.custom.compose.workflowTitle")}>
              <h4>{language.t("home.custom.compose.workflowTitle")}</h4>
              <p>
                <bdi>
                  {previewPlan()?.workflow?.name ??
                    state.selectedProfile?.profile.workflow?.relativePath ??
                    language.t("home.custom.compose.workflowNone")}
                </bdi>
              </p>
              <Show when={previewPlan()?.workflow?.steps}>
                {(steps) => (
                  <ol data-slot="custom-summary-steps">
                    <For each={steps()}>
                      {(step) => (
                        <li>
                          <bdi>{step.name ?? step.id}</bdi>
                        </li>
                      )}
                    </For>
                  </ol>
                )}
              </Show>
            </section>
            <section data-slot="custom-summary-section" aria-label={language.t("home.custom.compose.mcpTitle")}>
              <h4>{language.t("home.custom.compose.mcpTitle")}</h4>
              <Show
                when={(state.selectedProfile?.profile.mcpBindings?.length ?? 0) > 0}
                fallback={<p>{language.t("home.custom.use.mcpEmpty")}</p>}
              >
                <For each={state.selectedProfile?.profile.mcpBindings ?? []}>
                  {(binding) => (
                    <p>
                      <bdi>{binding.serverName}</bdi>
                    </p>
                  )}
                </For>
              </Show>
              <p>{language.t("home.custom.permissions.live")}</p>
            </section>
          </Show>
          <div data-slot="custom-summary-section">
            <Button
              type="button"
              size="small"
              variant="ghost"
              aria-expanded={state.summaryOpen}
              onClick={() => setState("summaryOpen", !state.summaryOpen)}
            >
              {language.t(state.summaryOpen ? "home.custom.use.summaryCollapse" : "home.custom.use.summaryExpand")}
            </Button>
            <Show when={state.summaryOpen}>
              <dl data-slot="custom-summary-source">
                <dt>{language.t("home.custom.source.label")}</dt>
                <dd>
                  {language.t(
                    props.workspace.selectedUse.kind === "builtin"
                      ? "home.custom.source.builtin"
                      : "home.custom.source.profile",
                  )}
                </dd>
                <Show when={state.selectedProfile}>
                  {(info) => (
                    <>
                      <dt>{language.t("home.custom.profile.path")}</dt>
                      <dd>
                        <bdi>{info().relativePath}</bdi>
                      </dd>
                      <dt>{language.t("home.custom.profile.revision")}</dt>
                      <dd>
                        <code>{info().revision}</code>
                      </dd>
                    </>
                  )}
                </Show>
              </dl>
            </Show>
          </div>
        </aside>
      </div>
    </section>
  )
}
