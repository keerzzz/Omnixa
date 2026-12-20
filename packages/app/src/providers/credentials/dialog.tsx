import type {
  LocationRef,
  ModelSourceConnectionRef,
  ProviderDefinitionInfo,
  ProviderDefinitionSaveInput,
  ProviderDefinitionSaveResult,
  ProviderDefinitionTargetRevision,
  ProviderDefinitionProbeInput,
  ProviderDiscoveryPreviewInput,
  ProviderDiscoveryRead,
  ProviderDiscoveryProbeResult,
} from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Checkbox } from "@omnixa/ui/checkbox"
import { useDialog } from "@omnixa/ui/context/dialog"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { Select } from "@omnixa/ui/select"
import { Switch } from "@omnixa/ui/switch"
import { TextField } from "@omnixa/ui/text-field"
import { Match, Predicate } from "effect"
import { batch, createEffect, createMemo, For, on, onCleanup, Show, untrack } from "solid-js"
import { createStore, produce, reconcile } from "solid-js/store"
import { useIntegrations } from "@/providers/catalog/integrations"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { useGlobal } from "@/runtime/server/runtime"
import { useLanguage } from "@/runtime/i18n/language"
import { showToast } from "@/shell/notifications/toast"
import {
  type FormState,
  type ModelRow,
  type ProviderProtocol,
  defaultThinkingLevelsByProtocol,
  detectBuiltinProviderMatch,
  editableProtocolFromPackage,
  headerRow,
  modelRow,
  protocolFromPackage,
  providerProtocols,
  suggestBaseURLNormalization,
  suggestProviderID,
  thinkingLevelsByProtocol,
  validateCustomProvider,
} from "./form"
import { countModelOverrides, modelOverridesFromDefinition } from "./model-override"
import { ModelOverrideDialog } from "./model-override-dialog"

type FormScope = { location?: LocationRef }

type PreviewRequestState = {
  generation: number
  key: string
  controller: AbortController | undefined
}

const statusLabels = {
  saved: "provider.custom.status.saved",
  unchanged: "provider.custom.status.unchanged",
  conflict: "provider.custom.status.conflict",
  failed: "provider.custom.status.failed",
  kept: "provider.custom.status.kept",
  created: "provider.custom.status.created",
  used: "provider.custom.status.used",
  skipped: "provider.custom.status.skipped",
  pending: "provider.custom.status.pending",
  ready: "provider.custom.status.ready",
  unavailable: "provider.custom.status.unavailable",
} as const

const commonHeaderPresets = [
  { key: "HTTP-Referer", value: "https://omnixa.ai/" },
  { key: "X-Title", value: "omnixa" },
  { key: "anthropic-version", value: "2023-06-01" },
  { key: "User-Agent", value: "omnixa/1.0" },
] as const

const CREDENTIAL_HEADER = /^(authorization|x-api-key|x-goog-api-key|api-key)$/i

const probeFixUserAgent = "codex_cli_rs/0.162.1"

type ProbeState = {
  loading: boolean
  result?: ProviderDiscoveryProbeResult
}

export function CustomProviderForm(
  props: {
    autofocus?: boolean
    directory?: string
    defaultLocation?: boolean
    providerID?: string
    modelID?: string
    targetPath?: string
    onSaved?: (providerID: string) => void
    onSelectBuiltin?: (providerID: string) => void
  } = {},
) {
  const dialog = useDialog()
  const data = useData()
  const sdk = useServerSDK()
  const global = useGlobal()
  const language = useLanguage()
  const integrations = useIntegrations(() => (props.defaultLocation ? undefined : props.directory))
  const definitions = data.location.provider.definition
  const discovery = data.location.provider.discovery
  const lifetime = { active: true, generation: 0 }

  const preview: PreviewRequestState = {
    generation: 0,
    key: "",
    controller: undefined,
  }

  // A form edits the Location it opened from, including while its parent route changes.
  const scope: FormScope = {
    location: props.defaultLocation || !props.directory ? undefined : { directory: props.directory },
  }

  const [state, setState] = createStore<{
    dismissedBaseURLSuggestion?: string
    dismissedBuiltinMatch?: string
    loading: boolean
    saving: boolean
    manualID: boolean
    allModels: boolean
    initialized: boolean
    targetPath?: string
    source?: ProviderDefinitionInfo
    request?: ProviderDefinitionSaveInput
    result?: ProviderDefinitionSaveResult
    confirmed: boolean
    error?: string
    sourceFingerprint?: string
    discoveryAuth: "active" | "none"
    connection?: ModelSourceConnectionRef
    fetching: boolean
    preview?: ProviderDiscoveryRead
    previewError?: string
    query: string
    poolOpen: boolean
    manualOpen: boolean
    manualInput: string
    probes: Record<string, ProbeState>
  }>({
    loading: true,
    saving: false,
    initialized: false,
    manualID: false,
    allModels: false,
    confirmed: false,
    targetPath: props.targetPath,
    discoveryAuth: "active",
    fetching: false,
    query: "",
    poolOpen: false,
    manualOpen: false,
    manualInput: "",
    probes: {},
  })

  const [form, setForm] = createStore<FormState>({
    providerID: props.providerID ?? "",
    name: "",
    baseURL: "",
    protocol: "chat",
    credentialAction: props.providerID ? "keep" : "create",
    credentialID: "",
    credentialLabel: "",
    envNames: "",
    apiKey: "",
    models: [modelRow()],
    headers: [headerRow()],
    discovery: { enabled: true, autoSync: false, listURL: "", listProtocol: "auto" },
    err: {},
  })

  const snapshot = () => definitions.list(scope.location)
  const target = () => snapshot()?.targets.find((item) => item.path === state.targetPath)
  const adoption = () => state.source?.definition.adoption
  const pending = () => adoption() !== undefined && adoption()?.phase !== "ready"
  const locked = () => state.saving || state.request !== undefined || pending()
  const effectiveProtocol = () => form.protocol ?? protocolFromPackage(state.source?.definition.package)

  const fallbackCredential = (): ProviderDiscoveryPreviewInput["credential"] =>
    state.discoveryAuth === "none"
      ? { type: "none" }
      : state.source !== undefined || props.providerID !== undefined
        ? { type: "active" }
        : { type: "none" }

  const baseURLSuggestion = createMemo(() => {
    const suggestion = suggestBaseURLNormalization(form.baseURL, effectiveProtocol())
    if (!suggestion || state.dismissedBaseURLSuggestion === suggestion.suggested) return undefined
    return suggestion
  })

  const builtinMatch = createMemo(() => {
    if (props.providerID) return undefined
    const match = detectBuiltinProviderMatch(
      form.baseURL,
      integrations.list().map((item) => ({ id: item.id, name: item.name })),
    )
    if (!match || state.dismissedBuiltinMatch === match.id) return undefined
    return match
  })

  const sourceFingerprint = createMemo(() =>
    JSON.stringify({
      providerID: form.providerID.trim(),
      baseURL: form.baseURL.trim(),
      protocol: form.protocol,
      credentialAction: form.credentialAction,
      credentialID: form.credentialID,
      apiKey: form.apiKey.trim(),
      env: form.envNames,
      target: state.targetPath,
      headers: form.headers
        .filter((header) => header.key.trim() || header.value.trim())
        .map((header) => [header.key.trim(), header.value.trim(), header.configKey, header.redacted]),
      enabled: form.discovery?.enabled,
      listURL: form.discovery?.listURL.trim(),
      listProtocol: form.discovery?.listProtocol,
    }),
  )

  const storedSource = () =>
    state.source !== undefined &&
    state.sourceFingerprint === sourceFingerprint() &&
    state.discoveryAuth !== "none" &&
    form.credentialAction === "keep"

  const modelList = () =>
    state.preview ??
    (storedSource() ? discovery.get(form.providerID.trim(), state.connection, scope.location) : undefined)

  const managedModel = (model: ModelRow) =>
    modelList()?.managed.find(
      (item) => item.ref.id === (model.configID ?? model.id.trim()) && item.modelID === model.id.trim(),
    )

  const origin = (value: string | undefined) => (value ? language.t("provider.model.origin." + value) : undefined)

  const candidateAdded = (id: string, refs: ProviderDiscoveryRead["candidates"][number]["managedRefs"]) =>
    form.models.some(
      (model) =>
        model.seedState !== "missing" &&
        (model.id.trim() === id || refs.some((ref) => ref.id === (model.configID ?? model.id.trim()))),
    )

  const candidates = () =>
    modelList()?.candidates.filter((candidate) =>
      `${candidate.id} ${candidate.metadata.name ?? ""}`.toLowerCase().includes(state.query.trim().toLowerCase()),
    ) ?? []

  const connectionOptions = () => [
    { key: "active", label: language.t("provider.discovery.activeConnection"), connection: undefined },
    { key: "none", label: language.t("provider.discovery.noAuthentication"), connection: undefined },
    ...(state.source?.connections ?? []).flatMap<{ key: string; label: string; connection: ModelSourceConnectionRef }>(
      (connection) => {
        if (connection.type === "credential")
          return [
            {
              key: "credential:" + connection.id,
              label: connection.label,
              connection: { type: "credential" as const, id: connection.id },
            },
          ]

        if (connection.type === "env")
          return [
            {
              key: "env:" + connection.name,
              label: connection.name,
              connection: { type: "env" as const, name: connection.name },
            },
          ]

        return []
      },
    ),
  ]

  const connectionKey = () => {
    if (state.connection?.type === "credential") return "credential:" + state.connection.id

    if (state.connection?.type === "env") return "env:" + state.connection.name

    return state.discoveryAuth
  }

  const completed = () => {
    if (state.confirmed) return true
    const result = state.result

    if (!result || (result.definition.status !== "saved" && result.definition.status !== "unchanged")) return false
    const adopted = result.info?.definition.adoption

    return adopted?.phase === "ready" && adopted.submissionID === result.submissionID
  }

  const connections = () =>
    (snapshot()?.definitions.find((item) => item.providerID === form.providerID)?.connections ?? []).filter(
      (connection) => connection.type === "credential",
    )

  const needsKey = () =>
    state.result?.credential.status === "pending" ||
    state.result?.credential.status === "failed" ||
    (pending() &&
      adoption()?.credentialAction === "create" &&
      adoption()?.stage === "credential" &&
      !connections().some((connection) => connection.id === adoption()?.credentialID))

  const current = (api: typeof sdk.api, generation: number) =>
    lifetime.active && sdk.api === api && lifetime.generation === generation

  const targetLabel = (item: ProviderDefinitionTargetRevision) =>
    language.t("provider.custom.scope." + item.scope) + " · " + item.path

  onCleanup(() => {
    lifetime.active = false
    discardPreview()
  })
  createEffect(
    on(
      () => [sdk.api, sourceFingerprint(), connectionKey()],
      () => discardPreview(),
      { defer: true },
    ),
  )
  createEffect(() => {
    const api = sdk.api
    const providerID = form.providerID.trim()
    const connection = state.connection

    if (state.loading || !state.initialized || !storedSource() || sdk.connection.status() !== "connected") return
    untrack(
      () =>
        // oxlint-disable-next-line anti-slop/no-unknown-parameters -- SAFETY: Promise rejection values are opaque; the handler guards Error before producing display text.
        void discovery.sync(providerID, connection, scope.location).catch((error: unknown) => {
          if (!lifetime.active || sdk.api !== api) return
          setState("previewError", error instanceof Error ? error.message : String(error))
        }),
    )
  })
  createEffect(() => {
    const api = sdk.api

    if (sdk.connection.status() !== "connected") return
    untrack(() => void load(api))
  })

  function initialize(info: ProviderDefinitionInfo) {
    setState("source", info)

    const modelRows = Object.entries(info.definition.models ?? {}).map(([id, model]) => ({
      ...modelRow(),
      configID: id,
      id: model.modelID ?? id,
      name: model.name ?? "",
      seed: model.seed,
      seedModelID: model.modelID ?? id,
      overrides: modelOverridesFromDefinition(model, protocolFromPackage(info.definition.package)),
    }))

    const headerRows = [
      ...Object.entries(info.definition.headers ?? {}).map(([key, value]) => ({ ...headerRow(), key, value })),
      ...info.redactedPaths.flatMap((path) => {
        const key = path[1]

        return path.length === 2 && path[0] === "headers" && key !== undefined
          ? [{ ...headerRow(), key, configKey: key, redacted: true }]
          : []
      }),
    ]

    setForm(
      reconcile({
        providerID: info.providerID,
        name: info.definition.name ?? info.providerID,
        baseURL: Predicate.isString(info.definition.settings?.baseURL) ? info.definition.settings.baseURL : "",
        protocol: editableProtocolFromPackage(info.definition.package),
        credentialAction:
          info.definition.adoption?.phase !== "ready" && info.definition.adoption
            ? info.definition.adoption.credentialAction
            : "keep",
        credentialID: info.definition.adoption?.credentialID ?? "",
        credentialLabel: info.definition.adoption?.credentialLabel ?? "",
        envNames: info.definition.env?.join(", ") ?? "",
        apiKey: "",
        models: modelRows.length ? modelRows : [modelRow()],
        headers: headerRows.length ? headerRows : [headerRow()],
        discovery: {
          enabled: info.definition.discovery?.enabled ?? true,
          autoSync: info.definition.discovery?.autoSync ?? false,
          listURL: info.definition.discovery?.list?.url ?? "",
          listProtocol: info.definition.discovery?.list?.protocol ?? "auto",
        },
        err: {},
      }),
    )
    setState("sourceFingerprint", sourceFingerprint())
  }

  function discardPreview() {
    const key = form.apiKey.trim()

    if (preview.key !== key) {
      preview.key = key
      setForm(
        "models",
        produce((rows) =>
          rows.forEach((model) => {
            if (model.seedState !== "draft" || !model.seed || model.seed.identity.connection !== undefined) return
            model.seed = undefined
            model.seedState = "missing"
          }),
        ),
      )
    }

    preview.generation++
    preview.controller?.abort()
    preview.controller = undefined
    setState({ fetching: false, preview: undefined, previewError: undefined })
  }

  function adoptSeeds(info: ProviderDefinitionInfo) {
    setForm(
      "models",
      produce((rows) =>
        rows.forEach((model) => {
          const id = model.configID ?? model.id.trim()
          const saved = info.definition.models?.[id]

          if (!saved || model.id.trim() !== (saved.modelID ?? id)) return
          model.seed = saved.seed
          model.seedModelID = saved.modelID ?? id
          model.seedState = undefined
        }),
      ),
    )
  }

  async function fetchModels() {
    if (locked() || state.loading || state.fetching) return

    const output = validateCustomProvider({
      intent: "preview",
      form,
      protocol: effectiveProtocol(),
      t: language.t,
      existingProviderIDs: new Set(snapshot()?.definitions.map((item) => item.providerID) ?? []),
      editingProviderID: props.providerID,
      definition: state.source?.definition,
      redactedPaths: state.source?.redactedPaths,
    })

    setForm("err", output.err)
    output.headers.forEach((error, index) => setForm("headers", index, "err", error))

    if (!output.result) return
    const api = sdk.api
    discardPreview()
    const generation = preview.generation
    const controller = new AbortController()
    preview.controller = controller
    setState("fetching", true)

    const fresh = () =>
      lifetime.active && api === sdk.api && generation === preview.generation && !controller.signal.aborted

    try {
      if (storedSource()) {
        const providerID = form.providerID.trim()
        const connection = state.connection
        await api.provider.discovery.refresh(
          { providerID, connection, force: true, location: scope.location },
          { signal: controller.signal },
        )

        if (!fresh()) return
        discovery.invalidate(providerID, connection, scope.location)
        await discovery.sync(providerID, connection, scope.location)

        return
      }

      const result = output.result
      const selected = target()

      const credential: ProviderDiscoveryPreviewInput["credential"] = result.key
        ? { type: "key", key: result.key }
        : state.discoveryAuth === "none"
          ? { type: "none" }
          : state.connection
            ? { type: "connection", connection: state.connection }
            : form.credentialAction === "use"
              ? { type: "connection", connection: { type: "credential", id: form.credentialID } }
              : fallbackCredential()

      const definition: ProviderDiscoveryPreviewInput["definition"] =
        state.source?.target && selected
          ? {
              type: "stored",
              target: { scope: selected.scope, path: selected.path },
              expectedDigest: selected.digest,
              patch: { set: result.definition, unset: result.unset },
            }
          : { type: "new", definition: result.definition }

      const response = await api.provider.discovery.preview(
        { providerID: result.providerID, definition, credential, location: scope.location },
        { signal: controller.signal },
      )

      if (!fresh()) return
      setState("preview", response.data)
      syncCandidatesFromPreview(response.data)
    } catch (error) {
      if (fresh()) setState("previewError", error instanceof Error ? error.message : String(error))
    } finally {
      if (fresh()) {
        setState("fetching", false)
        preview.controller = undefined
      }
    }
  }

  const candidateSeed = (
    inventory: NonNullable<ProviderDiscoveryRead["inventory"]>,
    candidate: ProviderDiscoveryRead["candidates"][number],
  ) => ({
    identity: inventory.identity,
    inventoryDigest: inventory.digest,
    observedAt: inventory.observedAt,
    metadata: candidate.metadata,
  })

  const addCandidates = (
    inventory: NonNullable<ProviderDiscoveryRead["inventory"]>,
    candidates: ReadonlyArray<ProviderDiscoveryRead["candidates"][number]>,
  ) => {
    if (!candidates.length) return
    if (props.modelID) setState("allModels", true)
    setForm(
      "models",
      produce((rows) => {
        const empty = rows.filter(
          (model) =>
            !model.id.trim() &&
            !model.name.trim() &&
            !Object.values(model.overrides ?? {}).some((value) => value && value !== "auto"),
        )

        empty.forEach((model) => rows.splice(rows.indexOf(model), 1))
        candidates.forEach((candidate) => {
          const seed = candidateSeed(inventory, candidate)
          const existing = rows.find((model) => model.seedState === "missing" && model.id.trim() === candidate.id)

          if (existing) {
            existing.seed = seed
            existing.seedModelID = candidate.id
            existing.seedState = "draft"

            return
          }

          rows.push({
            ...modelRow(),
            id: candidate.id,
            configID: candidate.id,
            seedModelID: candidate.id,
            seedState: "draft",
            seed,
          })
        })
      }),
    )
  }

  const draftEmpty = () =>
    form.models.every(
      (model) =>
        !model.id.trim() &&
        !model.name.trim() &&
        !Object.values(model.overrides ?? {}).some((value) => value && value !== "auto"),
    )

  const syncCandidatesFromPreview = (read: ProviderDiscoveryRead) => {
    const inventory = read.inventory
    if (!inventory || read.candidates.length === 0) return
    if (inventory.complete && read.candidates.length <= 10 && draftEmpty()) {
      addCandidates(
        inventory,
        read.candidates.filter((candidate) => !candidateAdded(candidate.id, candidate.managedRefs)),
      )
      return
    }
    setState("poolOpen", true)
  }

  const removeModelByID = (id: string) => {
    setForm(
      "models",
      produce((rows) => {
        const index = rows.findIndex((model) => model.id.trim() === id)
        if (index < 0) return
        if (rows.length <= 1) {
          rows[0] = modelRow()
          return
        }
        rows.splice(index, 1)
      }),
    )
  }

  const toggleCandidate = (candidate: ProviderDiscoveryRead["candidates"][number], checked: boolean) => {
    const inventory = modelList()?.inventory
    if (!inventory) return
    if (checked) {
      addCandidates(inventory, [candidate])
      return
    }
    removeModelByID(candidate.id)
  }

  const toggleFilteredBatch = () => {
    const filtered = candidates()
    return filtered.length > 25 ? filtered.slice(0, 25) : filtered
  }

  const toggleFilteredCandidates = () => {
    const inventory = modelList()?.inventory
    if (!inventory) return
    const filtered = candidates()
    if (!filtered.length) return
    const allAdded = filtered.every((candidate) => candidateAdded(candidate.id, candidate.managedRefs))
    if (allAdded) {
      const ids = new Set(filtered.map((candidate) => candidate.id))
      setForm(
        "models",
        produce((rows) => {
          const kept = rows.filter((model) => !ids.has(model.id.trim()))
          if (kept.length === 0) rows.splice(0, rows.length, modelRow())
          else rows.splice(0, rows.length, ...kept)
        }),
      )
      return
    }
    addCandidates(
      inventory,
      toggleFilteredBatch().filter((candidate) => !candidateAdded(candidate.id, candidate.managedRefs)),
    )
  }

  const addManualModels = () => {
    const ids = state.manualInput
      .split(/[\s,，\n]+/)
      .map((value) => value.trim())
      .filter(Boolean)
    if (!ids.length) return
    setForm(
      "models",
      produce((rows) => {
        const empty = rows.filter(
          (model) =>
            !model.id.trim() &&
            !model.name.trim() &&
            !Object.values(model.overrides ?? {}).some((value) => value && value !== "auto"),
        )
        empty.forEach((model) => rows.splice(rows.indexOf(model), 1))
        ids.forEach((id) => {
          if (rows.some((model) => model.id.trim() === id)) return
          rows.push({ ...modelRow(), id })
        })
      }),
    )
    setState({ manualInput: "", manualOpen: false })
  }

  const probeCredential = (result: NonNullable<ReturnType<typeof validateCustomProvider>["result"]>) =>
    result.key
      ? ({ type: "key", key: result.key } as const)
      : state.discoveryAuth === "none"
        ? ({ type: "none" } as const)
        : state.connection
          ? ({ type: "connection", connection: state.connection } as const)
          : form.credentialAction === "use"
            ? ({ type: "connection", connection: { type: "credential", id: form.credentialID } } as const)
            : fallbackCredential()

  async function probeModel(index: number) {
    const model = form.models[index]
    if (!model || locked() || state.loading) return
    const row = model.row
    const catalogID = (model.configID ?? model.id.trim()).trim()
    if (!catalogID) return
    const output = validateCustomProvider({
      intent: "preview",
      form,
      protocol: effectiveProtocol(),
      t: language.t,
      existingProviderIDs: new Set(snapshot()?.definitions.map((item) => item.providerID) ?? []),
      editingProviderID: props.providerID,
      definition: state.source?.definition,
      redactedPaths: state.source?.redactedPaths,
    })
    setForm("err", output.err)
    output.headers.forEach((error, headerIndex) => setForm("headers", headerIndex, "err", error))
    if (!output.result) return
    const modelOutput = validateCustomProvider({
      form: { ...form, models: [model] },
      protocol: effectiveProtocol(),
      t: language.t,
      existingProviderIDs: new Set(snapshot()?.definitions.map((item) => item.providerID) ?? []),
      editingProviderID: props.providerID,
      definition: state.source?.definition,
      redactedPaths: state.source?.redactedPaths,
    })
    const modelErrors = modelOutput.models[0] ?? {}
    setForm("models", index, "err", modelErrors)
    if (!modelOutput.result || Object.values(modelErrors).some(Boolean)) return
    const modelDefinition = modelOutput.result.definition.models?.[catalogID] ?? {}
    const modelUnset = modelOutput.result.unset.filter((path) => path[0] === "models" && path[1] === catalogID)
    const unsetPaths = new Map<string, (typeof output.result.unset)[number]>()
    for (const path of [
      ...output.result.unset.filter((path) => path[0] !== "models" || path[1] === catalogID),
      ...modelUnset,
    ])
      unsetPaths.set(JSON.stringify(path), path)
    const unset = Array.from(unsetPaths.values())
    const selected = target()
    const definition: ProviderDefinitionProbeInput["definition"] =
      state.source?.target && selected
        ? {
            type: "stored",
            target: { scope: selected.scope, path: selected.path },
            expectedDigest: selected.digest,
            patch: {
              set: { ...output.result.definition, models: { [catalogID]: modelDefinition } },
              unset,
            },
          }
        : {
            type: "new",
            definition: {
              ...output.result.definition,
              models: { [catalogID]: modelDefinition },
            },
          }
    setState("probes", row, { loading: true, result: undefined })
    try {
      const response = await sdk.api.provider.definition.probe({
        location: scope.location,
        providerID: output.result.providerID,
        definition,
        credential: probeCredential(output.result),
        modelID: catalogID,
      })
      if (!lifetime.active) return
      setState("probes", row, { loading: false, result: response.data })
    } catch (error) {
      if (!lifetime.active) return
      setState("probes", row, {
        loading: false,
        result: {
          ok: false,
          latencyMs: 0,
          errorKind: "unknown",
          message: error instanceof Error ? error.message : String(error),
        },
      })
    }
  }

  const applyProbeUserAgent = (index: number) => {
    const row = form.models[index]?.row
    setForm(
      "headers",
      produce((rows) => {
        const existing = rows.find((header) => header.key.trim().toLowerCase() === "user-agent")
        if (existing) {
          existing.value = probeFixUserAgent
          existing.err = {}
          return
        }
        const empty = rows.find(
          (header) => !header.key.trim() && !header.value.trim() && !header.configKey && !header.redacted,
        )
        if (empty) {
          empty.key = "User-Agent"
          empty.value = probeFixUserAgent
          empty.err = {}
          return
        }
        rows.push({ ...headerRow(), key: "User-Agent", value: probeFixUserAgent })
      }),
    )
    if (row) void probeModel(index)
  }

  const setProtocol = (protocol: ProviderProtocol) => {
    batch(() => {
      setForm("protocol", protocol)
      setForm("err", "baseURL", undefined)
      const levels = thinkingLevelsByProtocol[protocol]
      setForm(
        "models",
        produce((rows) => {
          rows.forEach((model) => {
            if (model.overrides?.thinkingMode !== "custom") return
            const kept = (model.overrides.thinkingLevels ?? []).filter((level) => levels.includes(level))
            model.overrides.thinkingLevels = kept.length ? kept : [...defaultThinkingLevelsByProtocol[protocol]]
          })
        }),
      )
    })
  }

  const applyBaseURLSuggestion = () => {
    const suggestion = baseURLSuggestion()
    if (!suggestion) return
    setField("baseURL", suggestion.suggested)
    if (suggestion.inferredProtocol && suggestion.inferredProtocol !== form.protocol)
      setProtocol(suggestion.inferredProtocol)
  }

  const openModelOverrides = (index: number) => {
    const model = form.models[index]
    if (!model) return
    const catalogID = model.configID ?? model.id.trim()
    const original = catalogID ? state.source?.definition.models?.[catalogID] : undefined
    void dialog.push(() => (
      <ModelOverrideDialog
        mode="draft"
        protocol={effectiveProtocol()}
        modelID={model.id.trim() || model.configID || ""}
        name={model.name}
        overrides={model.overrides}
        seed={model.seed}
        original={original}
        origins={managedModel(model)?.origins}
        disabled={locked() || state.loading}
        onApply={(next) => {
          batch(() => {
            setForm("models", index, "name", next.name)
            setForm("models", index, "overrides", reconcile(next.overrides))
            setForm("models", index, "err", {})
          })
        }}
      />
    ))
  }

  async function showModels(providerID: string, ids: readonly string[], api: typeof sdk.api, generation: number) {
    await global.models.ready.promise

    if (!current(api, generation)) return
    const existing = new Set(global.models.store.user.map((model) => model.providerID + ":" + model.modelID))
    global.models.show(ids.flatMap((id) => (existing.has(providerID + ":" + id) ? [] : [{ providerID, modelID: id }])))
  }

  async function load(api = sdk.api) {
    const generation = ++lifetime.generation
    setState({ loading: true, error: undefined })

    try {
      if (!scope.location) {
        await data.location.syncInfo()

        if (!current(api, generation)) return
        scope.location = data.location.default()
      }

      definitions.invalidate(scope.location)
      await definitions.sync(scope.location)

      if (!current(api, generation)) return
      const list = snapshot()

      if (!list) throw new Error(language.t("provider.custom.error.read"))
      const providerID = state.request?.providerID ?? props.providerID
      const path = state.request?.target.path ?? state.targetPath

      const info = list.definitions.find(
        (item) => item.providerID === providerID && (!path || item.target?.path === path),
      )

      if (!state.initialized) {
        if (props.providerID && info) initialize(info)
        setState(
          "targetPath",
          info?.target?.path ??
            state.targetPath ??
            list.targets.find((item) => item.scope === "global" && item.preferred && item.writable)?.path ??
            list.targets.find((item) => item.scope === "global" && item.writable)?.path,
        )

        if (props.providerID && info) setState("sourceFingerprint", sourceFingerprint())
        setState("initialized", true)
      }

      if (
        state.request &&
        info &&
        info.definition.adoption &&
        info.definition.adoption.submissionID === state.request.submissionID
      ) {
        setState("source", info)
        adoptSeeds(info)

        if (info.definition.adoption.phase !== "ready") {
          const request = state.request
          const saved = info.definition.adoption
          setState("request", {
            ...request,
            credential:
              saved.credentialAction === "create" && request.credential.type === "create"
                ? { ...request.credential, label: saved.credentialLabel, activate: saved.activate }
                : request.credential,
          })
        }

        if (info.definition.adoption.phase === "ready") {
          setState({ request: undefined, confirmed: true })
          await showModels(info.providerID, info.definition.adoption.addedModelIDs, api, generation)
        }
      }
    } catch (error) {
      if (!current(api, generation)) return
      setState("error", error instanceof Error ? error.message : String(error))
    } finally {
      if (current(api, generation)) setState({ loading: false, saving: false })
    }
  }

  function selectTarget(item: ProviderDefinitionTargetRevision | null) {
    if (!item || locked()) return
    setState("targetPath", item.path)

    if (!props.providerID) return

    const info = snapshot()?.definitions.find(
      (entry) => entry.providerID === props.providerID && entry.target?.path === item.path,
    )

    if (info) initialize(info)
  }

  const addModel = () =>
    setForm(
      "models",
      produce((rows) => {
        rows.push(modelRow())
      }),
    )

  const removeModel = (index: number) => {
    if (form.models.length <= 1) return
    setForm(
      "models",
      produce((rows) => {
        rows.splice(index, 1)
      }),
    )
  }

  const addHeader = () =>
    setForm(
      "headers",
      produce((rows) => {
        rows.push(headerRow())
      }),
    )

  const removeHeader = (index: number) => {
    if (form.headers.length <= 1) return
    setForm(
      "headers",
      produce((rows) => {
        rows.splice(index, 1)
      }),
    )
  }

  const setField = (key: "providerID" | "name" | "baseURL" | "apiKey" | "credentialLabel", value: string) => {
    setForm(key, value)
    if (key === "providerID") setState("manualID", true)
    if (key === "baseURL") setState({ dismissedBaseURLSuggestion: undefined, dismissedBuiltinMatch: undefined })
    if (!props.providerID && !state.manualID && (key === "name" || key === "baseURL")) {
      setForm(
        "providerID",
        suggestProviderID(form.name, form.baseURL, new Set(snapshot()?.definitions.map((entry) => entry.providerID))),
      )
      setForm("err", "providerID", undefined)
    }
    if (key === "apiKey" || key === "credentialLabel") return
    setForm("err", key, undefined)
  }

  const setModel = (index: number, key: "id" | "name", value: string) =>
    batch(() => {
      setForm("models", index, key, value)
      setForm("models", index, "err", key, undefined)
    })

  const setHeader = (index: number, key: "key" | "value", value: string) =>
    batch(() => {
      setForm("headers", index, key, value)
      setForm("headers", index, "err", key, undefined)
    })

  const selectCredentialAction = (action: FormState["credentialAction"]) => {
    if (form.credentialAction === action) return
    batch(() => {
      setForm("credentialAction", action)
      setForm("apiKey", "")
      setForm("err", "credentialID", undefined)
    })
  }

  const hasHeaderKey = (key: string) => form.headers.some((row) => row.key.trim().toLowerCase() === key.toLowerCase())

  const applyHeaderPreset = (preset: (typeof commonHeaderPresets)[number]) =>
    setForm(
      "headers",
      produce((rows) => {
        const existing = rows.find((row) => row.key.trim().toLowerCase() === preset.key.toLowerCase())
        if (existing) {
          if (!existing.value.trim() && !existing.redacted && preset.value) {
            existing.value = preset.value
            existing.err = { ...existing.err, value: undefined }
          }
          return
        }
        const empty = rows.find((row) => !row.key.trim() && !row.value.trim() && !row.configKey && !row.redacted)
        if (empty) {
          empty.key = preset.key
          empty.value = preset.value
          empty.err = {}
          return
        }
        rows.push({ ...headerRow(), key: preset.key, value: preset.value })
      }),
    )

  async function refreshCatalog() {
    const api = sdk.api
    const generation = lifetime.generation
    setState({ loading: true, error: undefined })
    data.location.integration.invalidate(scope.location)
    data.location.provider.invalidate(scope.location)
    data.location.model.invalidate(scope.location)
    definitions.invalidate(scope.location)

    try {
      await Promise.all([
        data.location.integration.sync(scope.location),
        data.location.provider.sync(scope.location),
        data.location.model.sync(scope.location),
        definitions.sync(scope.location),
      ])
    } catch (error) {
      if (current(api, generation)) setState("error", error instanceof Error ? error.message : String(error))
    } finally {
      if (current(api, generation)) setState("loading", false)
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault()

    if (state.saving || state.loading || completed()) return
    const selected = target()

    if (!selected?.writable) return

    const output = validateCustomProvider({
      form,
      protocol: effectiveProtocol(),
      t: language.t,
      existingProviderIDs: new Set(snapshot()?.definitions.map((item) => item.providerID) ?? []),
      editingProviderID: props.providerID ?? state.request?.providerID,
      definition: state.source?.definition,
      redactedPaths: state.source?.redactedPaths,
    })

    batch(() => {
      setForm("err", output.err)
      output.models.forEach((error, index) => setForm("models", index, "err", error))
      output.headers.forEach((error, index) => setForm("headers", index, "err", error))
    })

    if (!output.result) {
      if (props.modelID && output.models.some((row) => Object.values(row).some(Boolean))) setState("allModels", true)
      return
    }
    discardPreview()
    const result = output.result
    const prior = pending() ? adoption() : undefined
    const action = prior?.credentialAction ?? result.credentialAction

    const credential: ProviderDefinitionSaveInput["credential"] = Match.value(action).pipe(
      Match.when("use", () => ({ type: "use" as const, credentialID: prior?.credentialID ?? result.credentialID })),
      Match.when("create", () => ({
        type: "create" as const,
        key: result.key,
        label: (prior?.credentialLabel ?? form.credentialLabel) || undefined,
        activate: prior?.activate ?? true,
      })),
      Match.when("keep", () => ({ type: "keep" as const })),
      Match.exhaustive,
    )

    const request: ProviderDefinitionSaveInput = state.request
      ? {
          ...state.request,
          credential:
            state.request.credential.type === "create" && needsKey()
              ? { ...state.request.credential, key: result.key }
              : state.request.credential,
        }
      : {
          providerID: result.providerID,
          submissionID: prior?.submissionID ?? crypto.randomUUID(),
          target: { scope: selected.scope, path: selected.path },
          expectedDigest: selected.digest,
          patch: prior ? {} : { set: result.definition, unset: result.unset },
          credential,
        }

    const api = sdk.api
    const generation = lifetime.generation
    setState({ saving: true, request, error: undefined, result: undefined })

    try {
      const response = await api.provider.definition.save({ ...request, location: scope.location })

      if (!current(api, generation)) return
      setState("result", response.data)

      if (response.data.info && response.data.definition.status !== "conflict") {
        setState("source", response.data.info)

        if (response.data.definition.status === "saved" || response.data.definition.status === "unchanged")
          adoptSeeds(response.data.info)
      }

      const saved = response.data.info?.definition.adoption

      if (saved?.phase !== "ready" && saved?.credentialAction === "create" && request.credential.type === "create")
        setState("request", {
          ...request,
          credential: { ...request.credential, label: saved.credentialLabel, activate: saved.activate },
        })

      if (response.data.definition.status === "failed" || response.data.definition.status === "conflict") {
        setState("request", undefined)

        if (response.data.definition.status === "conflict" || !response.data.info?.definition.adoption)
          setState("error", response.data.definition.message ?? language.t("provider.custom.status.failed"))

        return
      }

      if (response.data.info?.definition.adoption?.phase !== "ready") return
      setState("request", undefined)
      await showModels(response.data.providerID, response.data.addedModelIDs, api, generation)

      if (!current(api, generation)) return
      await refreshCatalog()

      if (!current(api, generation)) return
      props.onSaved?.(response.data.providerID)

      if (response.data.catalog.status !== "ready" || state.error) return
      dialog.close()
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("provider.custom.saved.title", { provider: result.name }),
        description: language.t("provider.custom.saved.description"),
      })
    } catch (error) {
      if (!current(api, generation)) return
      setState("error", error instanceof Error ? error.message : String(error))
    } finally {
      if (current(api, generation)) setState("saving", false)
    }
  }

  const suggestionReasonKey = (reason: "endpoint-suffix" | "trailing-slash" | "missing-v1" | "protocol-switch") => {
    if (reason === "endpoint-suffix") return "provider.custom.baseURL.suggestion.endpointSuffix"
    if (reason === "trailing-slash") return "provider.custom.baseURL.suggestion.trailingSlash"
    if (reason === "protocol-switch") return "provider.custom.baseURL.suggestion.protocolSwitch"
    return "provider.custom.baseURL.suggestion.missingV1"
  }

  const discoveryLatency = () => {
    if (state.fetching || form.discovery?.enabled === false) return undefined
    return modelList()?.status.latencyMs
  }

  const formatDiscoveryError = (error: NonNullable<ProviderDiscoveryRead["status"]["error"]>) => {
    if (
      error.httpStatus !== undefined &&
      error.httpStatus !== 404 &&
      !error.message.includes(String(error.httpStatus))
    ) {
      return `${error.message} (${language.t("provider.discovery.httpStatus", { status: error.httpStatus })})`
    }
    return error.message
  }

  const modelOverrideErrors = (model: ModelRow) =>
    [
      model.err.context,
      model.err.inputLimit,
      model.err.outputLimit,
      model.err.compatibility,
      model.err.cost,
      model.err.quoteValidFrom,
      model.err.quoteValidUntil,
    ].filter((value): value is string => Boolean(value))

  return (
    <div class="flex flex-col gap-6 px-2.5 pb-3 overflow-y-auto max-h-[60vh]">
      <form onSubmit={(event) => void save(event)} class="px-2.5 pb-6 flex flex-col gap-6">
        <Show when={!props.modelID}>
          <p class="text-14-regular text-text-base">{language.t("provider.custom.description.native")}</p>
        </Show>
        <Show when={state.error}>
          <div role="alert" class="flex flex-col gap-2 text-13-regular text-text-base">
            <span>{state.error}</span>
            <Button
              type="button"
              size="small"
              variant="ghost"
              onClick={() => void load()}
              disabled={state.loading || state.saving}
            >
              {language.t(state.request ? "provider.custom.readback" : "common.retry")}
            </Button>
          </div>
        </Show>
        <Show when={state.result}>
          {(result) => (
            <div role="status" class="flex flex-col gap-2 text-13-regular text-text-base">
              <For
                each={[
                  { name: language.t("provider.custom.result.definition"), ...result().definition },
                  { name: language.t("provider.custom.result.credential"), ...result().credential },
                  { name: language.t("provider.custom.result.catalog"), ...result().catalog },
                ]}
              >
                {(step) => (
                  <div>
                    <span>
                      {step.name}: {language.t(statusLabels[step.status])}
                    </span>
                    <Show when={step.message}>
                      <p class="text-text-weak">{step.message}</p>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          )}
        </Show>
        <Show when={pending()}>
          <p role="status" class="text-13-regular text-text-base">
            {language.t("provider.custom.resume")}
          </p>
        </Show>
        <Show when={state.confirmed}>
          <p role="status" class="text-13-regular text-text-base">
            {language.t("provider.custom.readback.saved")}
          </p>
        </Show>

        <section class="flex min-w-0 flex-col gap-4" aria-label={language.t("provider.custom.section.connection")}>
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 class="text-14-medium text-text-strong">{language.t("provider.custom.section.connection")}</h2>
            <Show when={!props.providerID && (form.name.trim() || form.providerID.trim())}>
              <span class="text-12-regular font-mono text-text-weak break-all">
                {form.name.trim() || form.providerID.trim()}
                <Show when={form.providerID.trim() && form.name.trim()}>
                  <span> · {form.providerID.trim()}</span>
                </Show>
              </span>
            </Show>
          </div>

          <div class="flex flex-col gap-2">
            <TextField
              autofocus={!props.modelID && (props.autofocus ?? true)}
              label={language.t("provider.custom.field.baseURL.label")}
              placeholder={language.t("provider.custom.field.baseURL.placeholder")}
              value={form.baseURL}
              onChange={(v) => setField("baseURL", v)}
              validationState={form.err.baseURL ? "invalid" : undefined}
              error={form.err.baseURL}
              disabled={locked() || state.loading}
            />
            <Show when={baseURLSuggestion()}>
              {(suggestion) => (
                <div
                  role="status"
                  class="flex flex-col gap-2 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 p-3 text-12-regular text-text-base"
                >
                  <p class="break-all">
                    {language.t(suggestionReasonKey(suggestion().reason), { url: suggestion().suggested })}
                  </p>
                  <div class="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="small"
                      variant="neutral"
                      disabled={locked() || state.loading}
                      onClick={applyBaseURLSuggestion}
                    >
                      {language.t(
                        suggestion().inferredProtocol
                          ? "provider.custom.baseURL.suggestion.applyProtocol"
                          : "provider.custom.baseURL.suggestion.apply",
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      disabled={locked() || state.loading}
                      onClick={() => setState("dismissedBaseURLSuggestion", suggestion().suggested)}
                    >
                      {language.t("provider.custom.baseURL.suggestion.dismiss")}
                    </Button>
                  </div>
                </div>
              )}
            </Show>
            <Show when={builtinMatch()}>
              {(match) => (
                <div
                  role="status"
                  class="flex flex-col gap-2 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 p-3 text-12-regular text-text-base"
                >
                  <p>{language.t("provider.custom.builtinMatch.message", { provider: match().name })}</p>
                  <div class="flex flex-wrap gap-2">
                    <Show when={props.onSelectBuiltin}>
                      {(onSelect) => (
                        <Button
                          type="button"
                          size="small"
                          variant="neutral"
                          disabled={locked() || state.loading}
                          onClick={() => onSelect()(match().id)}
                        >
                          {language.t("provider.custom.builtinMatch.connect", { provider: match().name })}
                        </Button>
                      )}
                    </Show>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      disabled={locked() || state.loading}
                      onClick={() => setState("dismissedBuiltinMatch", match().id)}
                    >
                      {language.t("provider.custom.builtinMatch.dismiss")}
                    </Button>
                  </div>
                </div>
              )}
            </Show>
          </div>

          <div class="flex flex-col gap-2">
            <span class="text-13-medium text-text-base">{language.t("provider.custom.field.apiKey.label")}</span>
            <Show
              when={form.credentialAction === "create" || (!props.providerID && form.credentialAction !== "use")}
              fallback={
                <div class="flex min-w-0 flex-col gap-2">
                  <Show when={props.providerID}>
                    <div class="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 px-3 py-2 text-12-regular">
                      <div class="flex min-w-0 items-center gap-2">
                        <span class="inline-block h-2 w-2 shrink-0 rounded-full bg-v2-icon-icon-base" />
                        <span class="min-w-0 break-all text-text-base">
                          {language.t("provider.custom.credential.savedLabel", {
                            label: form.credentialLabel || connections()[0]?.label || form.credentialID || "default",
                          })}
                        </span>
                        <span class="shrink-0 font-mono text-text-weak">••••••••</span>
                      </div>
                      <div class="flex flex-wrap items-center gap-2">
                        <Show when={connections().length > 0}>
                          <Button
                            type="button"
                            size="small"
                            variant="ghost"
                            disabled={locked() || state.loading}
                            onClick={() => selectCredentialAction("use")}
                          >
                            {language.t("provider.custom.credential.use")}
                          </Button>
                        </Show>
                        <Button
                          type="button"
                          size="small"
                          variant="neutral"
                          disabled={locked() || state.loading}
                          onClick={() => selectCredentialAction("create")}
                        >
                          {language.t("provider.custom.credential.replaceKey")}
                        </Button>
                      </div>
                    </div>
                  </Show>
                </div>
              }
            >
              <TextField
                label={language.t("provider.custom.field.apiKey.label")}
                placeholder={language.t("provider.custom.field.apiKey.placeholder")}
                description={language.t("provider.custom.field.apiKey.description")}
                value={form.apiKey}
                onChange={(v) => setField("apiKey", v)}
                type="password"
                autocomplete="new-password"
                disabled={state.saving || state.loading || (locked() && !needsKey() && !state.error)}
              />
              <Show when={props.providerID && form.credentialAction === "create"}>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  class="self-start"
                  disabled={locked() || state.loading}
                  onClick={() => selectCredentialAction("keep")}
                >
                  {language.t("provider.custom.credential.cancelReplace")}
                </Button>
              </Show>
              <TextField
                label={language.t("provider.custom.credential.accountLabel")}
                value={form.credentialLabel}
                onChange={(value) => setField("credentialLabel", value)}
                disabled={locked() || state.loading}
              />
            </Show>
            <Show when={form.credentialAction === "use"}>
              <div class="flex flex-col gap-2">
                <Select
                  options={connections()}
                  current={connections().find((item) => item.id === form.credentialID)}
                  value={(item) => item.id}
                  label={(item) => item.label}
                  onSelect={(item) => {
                    if (item) setForm("credentialID", item.id)
                  }}
                  disabled={locked() || state.loading}
                  invalid={Boolean(form.err.credentialID)}
                  placeholder={language.t("provider.custom.credential.choose")}
                  aria-label={language.t("provider.custom.credential.choose")}
                />
                <Show when={form.err.credentialID}>
                  <span class="text-12-regular text-text-error">{form.err.credentialID}</span>
                </Show>
                <Show when={props.providerID}>
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    class="self-start"
                    disabled={locked() || state.loading}
                    onClick={() => selectCredentialAction("keep")}
                  >
                    {language.t("provider.custom.credential.cancelReplace")}
                  </Button>
                </Show>
              </div>
            </Show>
          </div>

          <div class="flex min-w-0 flex-col gap-2">
            <span class="text-13-medium text-text-base">{language.t("provider.custom.protocol.label")}</span>
            <div
              role="radiogroup"
              aria-label={language.t("provider.custom.protocol.label")}
              class="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2"
            >
              <For each={providerProtocols}>
                {(protocol) => {
                  const selected = () => form.protocol === protocol
                  return (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected()}
                      disabled={locked() || state.loading}
                      onClick={() => setProtocol(protocol)}
                      class="flex min-w-0 flex-col items-start gap-1 rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:border-v2-border-border-focus focus-visible:outline-none focus-visible:[box-shadow:inset_0_0_0_1px_var(--v2-border-border-focus)] disabled:cursor-not-allowed disabled:opacity-50"
                      classList={{
                        "border-v2-border-border-focus bg-v2-background-bg-layer-02": selected(),
                        "border-v2-border-border-base bg-transparent hover:bg-v2-overlay-simple-overlay-hover":
                          !selected(),
                      }}
                    >
                      <div class="flex w-full items-center justify-between gap-2">
                        <span class="min-w-0 text-13-medium text-text-strong break-all">
                          {language.t("provider.custom.protocol.card." + protocol)}
                        </span>
                        <Show when={selected()}>
                          <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
                        </Show>
                      </div>
                      <span class="w-full text-12-regular font-mono text-text-weak break-all">
                        {language.t("provider.custom.protocol.endpoint." + protocol)}
                      </span>
                    </button>
                  )
                }}
              </For>
            </div>
            <Show when={state.source?.definition.package && !form.protocol}>
              <p class="text-12-regular text-text-weak break-all">
                {language.t("provider.custom.protocol.existing", { package: state.source?.definition.package ?? "" })}
              </p>
            </Show>
          </div>
        </section>

        <section
          class="flex min-w-0 flex-col gap-4 border-t border-border-weak-base pt-4"
          aria-label={language.t("provider.custom.models.label")}
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex min-w-0 flex-col gap-0.5">
              <h2 class="text-14-medium text-text-strong">{language.t("provider.custom.models.label")}</h2>
              <p class="text-12-regular text-text-weak">{language.t("provider.custom.models.description")}</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="small"
                variant="neutral"
                onClick={() => void fetchModels()}
                disabled={locked() || state.loading || state.fetching || form.discovery?.enabled === false}
              >
                {language.t(modelList()?.inventory ? "provider.discovery.refresh" : "provider.discovery.fetch")}
              </Button>
              <Show when={state.fetching}>
                <Button type="button" size="small" variant="ghost" onClick={discardPreview}>
                  {language.t("provider.discovery.cancel")}
                </Button>
              </Show>
              <Show when={!props.modelID}>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  icon="plus-small"
                  onClick={() => setState("manualOpen", !state.manualOpen)}
                  disabled={locked() || state.loading}
                >
                  {language.t("provider.custom.models.manual")}
                </Button>
              </Show>
            </div>
          </div>
          <p class="text-12-regular text-text-weak">{language.t("provider.custom.probe.quotaNotice")}</p>
          <Show when={props.modelID && form.models.length > 1}>
            <Button
              type="button"
              variant="ghost"
              size="small"
              aria-expanded={state.allModels}
              onClick={() => setState("allModels", !state.allModels)}
            >
              {language.t(state.allModels ? "provider.custom.focusModel" : "provider.custom.showModels")}
            </Button>
          </Show>
          <p role="status" class="text-12-regular text-text-weak">
            {language.t(
              "provider.discovery.phase." +
                (state.fetching
                  ? "fetching"
                  : form.discovery?.enabled === false
                    ? "disabled"
                    : (modelList()?.status.phase ?? "idle")),
            )}
            <Show when={discoveryLatency() !== undefined}>
              <span> · {language.t("provider.discovery.latency", { ms: discoveryLatency()! })}</span>
            </Show>
          </p>
          <Show when={state.previewError}>
            <p role="alert" class="text-13-regular text-text-base">
              {state.previewError}
            </p>
          </Show>
          <Show when={modelList()}>
            {(list) => (
              <>
                <Show when={list().status.error}>
                  {(error) => (
                    <div role="alert" class="flex flex-col gap-1 text-13-regular text-text-base">
                      <p>{formatDiscoveryError(error())}</p>
                      <Show when={error().httpStatus === 404}>
                        <p class="text-12-regular text-text-weak">{language.t("provider.discovery.http404")}</p>
                      </Show>
                    </div>
                  )}
                </Show>
                <Show
                  when={
                    list().inventory?.complete &&
                    (list().status.phase === "failed" || list().status.phase === "partial")
                  }
                >
                  <p class="text-12-regular text-text-weak">
                    {language.t("provider.discovery.previousSuccess", {
                      time: new Date(list().inventory!.observedAt).toLocaleString(language.intl()),
                    })}
                  </p>
                </Show>
                <Show when={storedSource() && list().inventory && !list().status.cachePersisted}>
                  <p class="text-12-regular text-text-weak">{language.t("provider.discovery.cacheNotSaved")}</p>
                </Show>
                <Show when={list().inventory && (state.poolOpen || list().candidates.length > 10)}>
                  <div class="flex min-w-0 flex-col gap-3 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 p-3">
                    <p class="text-12-regular text-text-weak">
                      {language.plural(
                        list().candidates.length <= 10
                          ? "provider.discovery.threshold.small"
                          : "provider.discovery.threshold.large",
                        list().candidates.length,
                      )}
                    </p>
                    <TextField
                      label={language.t("provider.discovery.search")}
                      type="search"
                      value={state.query}
                      onChange={(value) => setState("query", value)}
                      disabled={locked()}
                    />
                    <div class="flex max-h-52 flex-col gap-3 overflow-y-auto pr-1">
                      <Show
                        when={candidates().length}
                        fallback={
                          <p class="text-12-regular text-text-weak">
                            {language.t(
                              list().candidates.length ? "provider.discovery.noMatches" : "provider.discovery.empty",
                            )}
                          </p>
                        }
                      >
                        <For each={candidates().slice(0, 40)}>
                          {(candidate) => {
                            const added = () => candidateAdded(candidate.id, candidate.managedRefs)
                            return (
                              <div class="flex min-w-0 items-start justify-between gap-3">
                                <Checkbox
                                  checked={added()}
                                  disabled={locked() || state.loading}
                                  onChange={(checked) => toggleCandidate(candidate, checked)}
                                >
                                  <span class="flex min-w-0 flex-col gap-1">
                                    <span class="text-13-medium text-text-base break-all">
                                      {candidate.metadata.name ?? candidate.id}
                                    </span>
                                    <span class="text-12-regular text-text-weak break-all">{candidate.id}</span>
                                  </span>
                                </Checkbox>
                                <span class="shrink-0 text-12-regular text-text-weak">
                                  {language.t(
                                    added()
                                      ? "provider.discovery.alreadyAdded"
                                      : "provider.model.quote." + (candidate.metadata.quote?.status ?? "unknown"),
                                  )}
                                </span>
                              </div>
                            )
                          }}
                        </For>
                      </Show>
                    </div>
                    <Show when={candidates().length > 40}>
                      <p class="text-12-regular text-text-weak">
                        {language.plural("provider.discovery.more", candidates().length)}
                      </p>
                    </Show>
                    <Button
                      type="button"
                      size="small"
                      variant="neutral"
                      class="self-start"
                      onClick={toggleFilteredCandidates}
                      disabled={locked() || candidates().length === 0}
                    >
                      {language.plural(
                        candidates().length > 0 &&
                          candidates().every((candidate) => candidateAdded(candidate.id, candidate.managedRefs))
                          ? "provider.discovery.toggleFiltered.remove"
                          : "provider.discovery.toggleFiltered.add",
                        candidates().length > 0 &&
                          candidates().every((candidate) => candidateAdded(candidate.id, candidate.managedRefs))
                          ? candidates().length
                          : toggleFilteredBatch().length,
                      )}
                    </Button>
                  </div>
                </Show>
              </>
            )}
          </Show>
          <Show when={!props.modelID && state.manualOpen}>
            <div class="flex flex-wrap items-end gap-2">
              <div class="min-w-0 flex-1">
                <TextField
                  label={language.t("provider.custom.models.manual.label")}
                  placeholder={language.t("provider.custom.models.manual.placeholder")}
                  value={state.manualInput}
                  onChange={(value) => setState("manualInput", value)}
                  disabled={locked() || state.loading}
                />
              </div>
              <Button
                type="button"
                size="small"
                variant="neutral"
                onClick={addManualModels}
                disabled={locked() || state.loading || !state.manualInput.trim()}
              >
                {language.t("provider.custom.models.manual.add")}
              </Button>
            </div>
          </Show>
          <For each={form.models}>
            {(m, i) => {
              const overrideCount = () => countModelOverrides("", m.overrides)
              const errors = () => modelOverrideErrors(m)
              const probe = () => state.probes[m.row]
              const thinkingSummary = () => {
                const mode = m.overrides?.thinkingMode ?? "auto"
                if (mode === "preserve")
                  return language.plural(
                    "provider.custom.thinking.summary.preserve",
                    m.overrides?.preservedVariantCount ?? 0,
                  )
                if (mode === "custom")
                  return language.plural(
                    "provider.custom.thinking.summary.custom",
                    m.overrides?.thinkingLevels?.length ?? 0,
                  )
                if (mode === "hidden") return language.t("provider.custom.thinking.summary.hidden")
                return language.t("provider.custom.thinking.summary.auto")
              }
              return (
                <div
                  class="flex min-w-0 flex-col gap-3 rounded-md border border-v2-border-border-base p-3"
                  classList={{ hidden: !!props.modelID && !state.allModels && m.configID !== props.modelID }}
                  data-row={m.row}
                >
                  <div class="flex flex-wrap items-start gap-3">
                    <div class="min-w-0 flex-1">
                      <TextField
                        label={language.t("provider.custom.models.id.label")}
                        placeholder={language.t("provider.custom.models.id.placeholder")}
                        autocomplete="off"
                        value={m.id}
                        onChange={(v) => setModel(i(), "id", v)}
                        validationState={m.err.id ? "invalid" : undefined}
                        error={m.err.id}
                        disabled={locked() || state.loading}
                      />
                    </div>
                    <div class="min-w-0 flex-1">
                      <TextField
                        label={language.t("provider.custom.models.name.label")}
                        placeholder={language.t("provider.custom.models.name.placeholder")}
                        autocomplete="off"
                        value={m.name}
                        description={origin(managedModel(m)?.origins.name)}
                        onChange={(v) => setModel(i(), "name", v)}
                        validationState={m.err.name ? "invalid" : undefined}
                        error={m.err.name}
                        disabled={locked() || state.loading}
                      />
                    </div>
                    <IconButton
                      type="button"
                      icon={<Icon name="trash" />}
                      variant="ghost"
                      class="mt-7"
                      onClick={() => removeModel(i())}
                      disabled={form.models.length <= 1 || locked() || state.loading}
                      aria-label={language.t("provider.custom.models.remove")}
                    />
                  </div>
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <Show
                      when={m.seed || managedModel(m)}
                      fallback={
                        <span class="text-12-regular text-text-weak">{language.t("provider.discovery.manual")}</span>
                      }
                    >
                      <p class="text-12-regular text-text-weak">
                        {language.t(m.seed ? "provider.discovery.imported" : "provider.discovery.manual")}
                        <Show when={managedModel(m)}>
                          {(item) => <span> · {language.t("provider.discovery.membership." + item().membership)}</span>}
                        </Show>
                      </p>
                    </Show>
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-12-regular text-text-weak">{thinkingSummary()}</span>
                      <Button
                        type="button"
                        size="small"
                        variant="neutral"
                        onClick={() => void probeModel(i())}
                        disabled={locked() || state.loading || !m.id.trim() || Boolean(probe()?.loading)}
                      >
                        {language.t(probe()?.loading ? "provider.custom.probe.running" : "provider.custom.probe.test")}
                      </Button>
                      <span class="text-12-regular text-text-weak">
                        {overrideCount() > 0
                          ? language.plural("provider.model.override.summary.count", overrideCount())
                          : language.t("provider.model.override.summary.none")}
                      </span>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        onClick={() => openModelOverrides(i())}
                        disabled={locked() || state.loading}
                      >
                        {language.t("provider.model.overrides")}
                      </Button>
                    </div>
                  </div>
                  <Show when={probe()?.result}>
                    {(result) => (
                      <div
                        role={result().ok ? "status" : "alert"}
                        class="flex min-w-0 flex-col gap-2 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 p-3 text-12-regular text-text-base"
                      >
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <span class="break-all">
                            {result().ok
                              ? language.t("provider.custom.probe.success")
                              : language.t("provider.custom.probe.failed", { message: result().message ?? "" })}
                          </span>
                          <span class="shrink-0 font-mono text-text-weak">
                            {language.t("provider.discovery.latency", { ms: result().latencyMs })}
                          </span>
                        </div>
                        <Show when={!result().ok && result().httpStatus === 403}>
                          <div class="flex flex-wrap items-center justify-between gap-2">
                            <span class="text-text-weak">{language.t("provider.custom.probe.userAgentHint")}</span>
                            <Button
                              type="button"
                              size="small"
                              variant="neutral"
                              onClick={() => applyProbeUserAgent(i())}
                              disabled={locked() || state.loading}
                            >
                              {language.t("provider.custom.probe.fixUserAgent")}
                            </Button>
                          </div>
                        </Show>
                      </div>
                    )}
                  </Show>
                  <Show when={errors().length > 0}>
                    <p role="alert" class="text-12-regular text-text-error">
                      {errors().join(" ")}
                    </p>
                  </Show>
                </div>
              )
            }}
          </For>
          <Show when={!props.modelID}>
            <Button
              type="button"
              size="small"
              variant="ghost"
              icon="plus-small"
              onClick={addModel}
              class="self-start"
              disabled={locked() || state.loading}
            >
              {language.t("provider.custom.models.add")}
            </Button>
          </Show>
        </section>

        <details
          class="min-w-0 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 p-3"
          open={
            !!form.err.providerID ||
            !!form.err.name ||
            !!form.err.credentialID ||
            !!form.err.discoveryURL ||
            form.headers.some((row) => !!row.err.key || !!row.err.value)
          }
        >
          <summary class="text-14-medium text-text-strong">{language.t("provider.custom.advanced.title")}</summary>
          <div class="mt-3 flex flex-col gap-4">
            <div class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                label={language.t("provider.custom.field.name.label")}
                placeholder={language.t("provider.custom.field.name.placeholder")}
                value={form.name}
                onChange={(v) => setField("name", v)}
                validationState={form.err.name ? "invalid" : undefined}
                error={form.err.name}
                disabled={locked() || state.loading}
              />
              <TextField
                label={language.t("provider.custom.field.providerID.label")}
                placeholder={language.t("provider.custom.field.providerID.placeholder")}
                description={language.t("provider.custom.field.providerID.description")}
                value={form.providerID}
                onChange={(v) => setField("providerID", v)}
                validationState={form.err.providerID ? "invalid" : undefined}
                error={form.err.providerID}
                disabled={props.providerID !== undefined || locked() || state.loading}
              />
            </div>
            <div class="flex flex-col gap-2">
              <span class="text-13-medium text-text-base">{language.t("provider.custom.scope.label")}</span>
              <Select
                options={snapshot()?.targets.filter((item) => item.writable) ?? []}
                current={target()}
                value={(item) => item.path}
                label={targetLabel}
                onSelect={selectTarget}
                disabled={locked() || state.loading}
                placeholder={language.t(state.loading ? "common.loading" : "provider.custom.scope.unavailable")}
                aria-label={language.t("provider.custom.scope.label")}
              />
              <Show when={state.source?.inherited.length}>
                <p class="text-12-regular text-text-weak">
                  {language.t("provider.custom.inherited", {
                    sources:
                      state.source?.inherited
                        .map((source) => source.path ?? language.t(`provider.custom.scope.${source.scope}`))
                        .join(", ") ?? "",
                  })}
                </p>
              </Show>
            </div>
            <TextField
              label={language.t("provider.custom.env.label")}
              description={language.t("provider.custom.env.description")}
              value={form.envNames}
              onChange={(value) => setForm("envNames", value)}
              disabled={locked() || state.loading}
            />
            <section
              class="flex min-w-0 flex-col gap-3 border-t border-border-weak-base pt-3"
              aria-label={language.t("provider.custom.headers.label")}
            >
              <span class="text-13-medium text-text-base">{language.t("provider.custom.headers.label")}</span>
              <div class="flex flex-col gap-2">
                <span class="text-12-regular text-text-weak">{language.t("provider.custom.headers.presets")}</span>
                <div
                  class="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label={language.t("provider.custom.headers.presets")}
                >
                  <For each={commonHeaderPresets}>
                    {(preset) => {
                      const added = () => hasHeaderKey(preset.key)
                      return (
                        <button
                          type="button"
                          disabled={locked() || state.loading}
                          aria-pressed={added()}
                          onClick={() => applyHeaderPreset(preset)}
                          class="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-12-regular transition-colors focus-visible:border-v2-border-border-focus focus-visible:outline-none focus-visible:[box-shadow:inset_0_0_0_1px_var(--v2-border-border-focus)] disabled:cursor-not-allowed disabled:opacity-50"
                          classList={{
                            "border-v2-border-border-focus bg-v2-background-bg-layer-02 text-text-strong": added(),
                            "border-v2-border-border-base bg-transparent text-text-base hover:bg-v2-overlay-simple-overlay-hover":
                              !added(),
                          }}
                        >
                          <Icon name={added() ? "check" : "plus-small"} size="small" class="shrink-0" />
                          <span>{preset.key}</span>
                          <Show when={preset.value}>
                            <span class="text-text-weak">{preset.value}</span>
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
              <Show
                when={
                  form.headers.some((row) => CREDENTIAL_HEADER.test(row.key.trim())) &&
                  (Boolean(form.apiKey.trim()) || form.credentialAction === "use" || props.providerID !== undefined)
                }
              >
                <p class="text-12-regular text-text-weak">{language.t("provider.custom.headers.credentialOverride")}</p>
              </Show>
              <For each={form.headers}>
                {(h, i) => (
                  <div class="flex gap-2 items-start" data-row={h.row}>
                    <div class="flex-1">
                      <TextField
                        label={language.t("provider.custom.headers.key.label")}
                        hideLabel
                        placeholder={language.t("provider.custom.headers.key.placeholder")}
                        value={h.key}
                        onChange={(v) => setHeader(i(), "key", v)}
                        validationState={h.err.key ? "invalid" : undefined}
                        error={h.err.key}
                        disabled={locked() || state.loading}
                      />
                    </div>
                    <div class="flex-1">
                      <TextField
                        label={language.t("provider.custom.headers.value.label")}
                        hideLabel
                        placeholder={language.t(
                          h.redacted ? "provider.custom.headers.redacted" : "provider.custom.headers.value.placeholder",
                        )}
                        value={h.value}
                        onChange={(v) => setHeader(i(), "value", v)}
                        validationState={h.err.value ? "invalid" : undefined}
                        error={h.err.value}
                        type={h.redacted ? "password" : "text"}
                        disabled={locked() || state.loading}
                      />
                    </div>
                    <IconButton
                      type="button"
                      icon={<Icon name="trash" />}
                      variant="ghost"
                      class="mt-1.5"
                      onClick={() => removeHeader(i())}
                      disabled={form.headers.length <= 1 || locked() || state.loading}
                      aria-label={language.t("provider.custom.headers.remove")}
                    />
                  </div>
                )}
              </For>
              <Button
                type="button"
                size="small"
                variant="ghost"
                icon="plus-small"
                onClick={addHeader}
                class="self-start"
                disabled={locked() || state.loading}
              >
                {language.t("provider.custom.headers.add")}
              </Button>
            </section>
            <section
              class="flex min-w-0 flex-col gap-3 border-t border-border-weak-base pt-3"
              aria-label={language.t("provider.discovery.title")}
            >
              <span class="text-13-medium text-text-base">{language.t("provider.discovery.title")}</span>
              <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
                <Switch
                  checked={form.discovery?.enabled ?? true}
                  onChange={(value) => setForm("discovery", "enabled", value)}
                  disabled={locked() || state.loading}
                >
                  {language.t("provider.discovery.source")}
                </Switch>
                <Switch
                  checked={form.discovery?.autoSync ?? false}
                  onChange={(value) => setForm("discovery", "autoSync", value)}
                  disabled={locked() || state.loading}
                >
                  {language.t("provider.discovery.autoSync")}
                </Switch>
              </div>
              <div class="flex flex-col gap-2">
                <span class="text-13-medium text-text-base">{language.t("provider.discovery.connection")}</span>
                <Select
                  options={connectionOptions()}
                  current={connectionOptions().find((item) => item.key === connectionKey())}
                  value={(item) => item.key}
                  label={(item) => item.label}
                  onSelect={(item) => {
                    if (!item) return
                    setState({
                      connection: item.connection,
                      discoveryAuth: item.key === "none" ? "none" : "active",
                    })
                  }}
                  disabled={locked() || state.loading}
                  aria-label={language.t("provider.discovery.connection")}
                />
              </div>
              <div class="flex flex-col gap-2">
                <span class="text-13-medium text-text-base">{language.t("provider.discovery.protocol")}</span>
                <Select
                  options={["auto", "openai", "anthropic", "google"] as const}
                  current={form.discovery?.listProtocol ?? "auto"}
                  label={(value) => language.t("provider.discovery.protocol." + value)}
                  onSelect={(value) => {
                    if (value) setForm("discovery", "listProtocol", value)
                  }}
                  disabled={locked() || state.loading}
                  aria-label={language.t("provider.discovery.protocol")}
                />
              </div>
              <TextField
                label={language.t("provider.discovery.listURL")}
                value={form.discovery?.listURL ?? ""}
                onChange={(value) => {
                  setForm("discovery", "listURL", value)
                  setForm("err", "discoveryURL", undefined)
                }}
                validationState={form.err.discoveryURL ? "invalid" : undefined}
                error={form.err.discoveryURL}
                disabled={locked() || state.loading}
              />
            </section>
          </div>
        </details>

        <div class="flex flex-wrap items-center gap-2 border-t border-border-weak-base pt-4">
          <Show when={!completed()}>
            <Button
              class="w-auto self-start"
              type="submit"
              size="large"
              variant="contrast"
              disabled={state.saving || state.loading || !target()?.writable}
            >
              {language.t(
                state.saving
                  ? "common.saving"
                  : pending() || state.request
                    ? "provider.custom.continue"
                    : "common.save",
              )}
            </Button>
          </Show>
          <Show when={completed()}>
            <Button type="button" variant="neutral" onClick={() => void refreshCatalog()} disabled={state.loading}>
              {language.t("provider.discovery.refresh")}
            </Button>
          </Show>
          <Button type="button" variant="ghost" onClick={() => dialog.close()}>
            {language.t("provider.custom.done")}
          </Button>
        </div>
      </form>
    </div>
  )
}
