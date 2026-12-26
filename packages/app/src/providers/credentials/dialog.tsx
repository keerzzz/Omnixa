import type {
  LocationRef,
  ModelSourceConnectionRef,
  ProviderDefinitionInfo,
  ProviderDefinitionSaveInput,
  ProviderDefinitionSaveResult,
  ProviderDefinitionTargetRevision,
  ProviderDiscoveryPreviewInput,
  ProviderDiscoveryRead,
  ProviderDiscoveryProbeResult,
} from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Checkbox } from "@omnixa/ui/checkbox"
import { useDialog, useDialogLayer } from "@omnixa/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "@omnixa/ui/dialog"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { Select } from "@omnixa/ui/select"
import { Switch } from "@omnixa/ui/switch"
import { TextField } from "@omnixa/ui/text-field"
import { Match, Predicate, Schema } from "effect"
import { ModelSource } from "@omnixa/schema/model-source"
import { batch, createEffect, createMemo, createUniqueId, For, on, onCleanup, Show, untrack } from "solid-js"
import { createStore, produce, reconcile } from "solid-js/store"
import { useIntegrations } from "@/providers/catalog/integrations"
import { connectionOptions, connectionRef, connectionRefKey } from "@/providers/models/key"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { useGlobal } from "@/runtime/server/runtime"
import { useLanguage } from "@/runtime/i18n/language"
import { showToast } from "@/shell/notifications/toast"
import {
  type FormState,
  type ModelRow,
  type ProviderProtocol,
  detectBuiltinProviderMatch,
  editableProtocolFromPackage,
  headerRow,
  modelRow,
  protocolFromPackage,
  providerProtocols,
  suggestBaseURLNormalization,
  suggestProviderID,
  validateThinkingLevels,
  validateCustomProvider,
} from "./form"
import {
  countModelOverrides,
  createModelOverrideDraft,
  createPriceTierRow,
  emptyModelOverrideDraft,
  type ModelOverrideDraft,
  modelOverridesFromDefinition,
  toModelOverrides,
  validatePriceTiers,
} from "./model-override"
import { ModelOverrideFields, useModelFieldDismiss } from "./model-override-fields"
import { ModelProperties } from "./model-properties"
import { connectionDefinition, connectionPatch } from "./definition"
import { ProviderDraft } from "./draft"
import { Persist, persisted } from "@/runtime/persistence/storage"

type EditableModel = Omit<ModelRow, "name" | "overrides"> & { fields: ModelOverrideDraft }

const editableModel = (): EditableModel => ({
  row: modelRow().row,
  id: "",
  fields: createModelOverrideDraft(""),
  err: {},
})

const emptyModel = (model: EditableModel) =>
  !model.id.trim() && !countModelOverrides(model.fields.name, toModelOverrides(model.fields).overrides)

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
const TENANT_HEADER = /^(openai-organization|openai-project|(?:x-)?tenant(?:-id)?|x-organization-id|x-project-id)$/i
const sameSource = Schema.toEquivalence(Schema.toEncoded(ModelSource.Identity))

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
    connection?: ModelSourceConnectionRef
    addConnection?: boolean
    onBack?: () => void
    setBack?: (handler: () => void) => void
    onSaved?: (providerID: string) => void
    onSelectBuiltin?: (providerID: string) => void
  } = {},
) {
  const dialog = useDialog()
  const layer = useDialogLayer()
  const dialogID = layer?.id
  const protocolGroup = createUniqueId()
  const data = useData()
  const sdk = useServerSDK()
  const global = useGlobal()
  const language = useLanguage()
  const integrations = useIntegrations(() => (props.defaultLocation ? undefined : props.directory))
  const definitions = data.location.provider.definition
  const discovery = data.location.provider.discovery
  const lifetime = { active: true, generation: 0 }
  const modelInputs = new Map<string, HTMLInputElement>()
  const [draft, setDraft, , draftReady, flushDraft] = persisted(
    Persist.serverScoped(
      sdk.scope,
      props.directory ?? "",
      undefined,
      "provider-form-" +
        JSON.stringify([props.providerID, props.targetPath, props.connection, props.addConnection]) +
        ".v1",
    ),
    ProviderDraft,
    {},
  )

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
    dismissedExistingMatch?: string
    existingProviderID?: string
    newConnection: boolean
    clean?: string
    confirming: boolean
    destinationConfirmed: boolean
    keyCleared: boolean
    showKey: boolean
    loading: boolean
    saving: boolean
    manualID: boolean
    allModels: boolean
    initialized: boolean
    offerDraft: boolean
    collapsedCandidates: boolean
    targetPath?: string
    expectedDigest?: string | null
    source?: ProviderDefinitionInfo
    request?: ProviderDefinitionSaveInput
    result?: ProviderDefinitionSaveResult
    confirmed: boolean
    error?: string
    sourceFingerprint?: string
    discoveryAuth: "active" | "none"
    connection?: ModelSourceConnectionRef
    editingConnection?: ModelSourceConnectionRef
    fetching: boolean
    preview?: ProviderDiscoveryRead
    previewError?: string
    query: string
    candidateSelection: string[]
    protocolSelection?: string[]
    manualOpen: boolean
    manualInput: string
    probes: Partial<Record<string, ProbeState>>
  }>({
    loading: true,
    newConnection: props.addConnection ?? false,
    confirming: false,
    destinationConfirmed: false,
    keyCleared: false,
    showKey: false,
    saving: false,
    initialized: false,
    offerDraft: false,
    collapsedCandidates: false,
    manualID: false,
    allModels: false,
    confirmed: false,
    targetPath: props.targetPath,
    editingConnection: props.connection,
    discoveryAuth: "active",
    fetching: false,
    query: "",
    candidateSelection: [],
    manualOpen: false,
    manualInput: "",
    probes: {},
  })

  const [form, setForm] = createStore<Omit<FormState, "models"> & { models: EditableModel[] }>({
    providerID: props.providerID ?? "",
    name: "",
    baseURL: "",
    protocol: "chat",
    credentialAction: props.providerID ? "keep" : "create",
    credentialID: "",
    credentialLabel: "",
    envNames: "",
    apiKey: "",
    models: [],
    headers: [headerRow()],
    discovery: { enabled: true, autoSync: false, listURL: "", listProtocol: "auto" },
    err: {},
  })

  const snapshot = () => definitions.list(scope.location)
  const editingProviderID = () => state.existingProviderID ?? props.providerID
  const target = () => snapshot()?.targets.find((item) => item.path === state.targetPath)
  const authored = () => state.source && connectionDefinition(state.source, state.editingConnection)
  const adoption = () => authored()?.definition.adoption
  const pending = () => adoption() !== undefined && adoption()?.phase !== "ready"
  const locked = () => state.saving || state.request !== undefined || pending()
  const addingKey = () => Boolean(editingProviderID()) && form.credentialAction === "create" && !locked()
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
    if (editingProviderID()) return undefined
    const match = detectBuiltinProviderMatch(
      form.baseURL,
      integrations.list().map((item) => ({ id: item.id, name: item.name })),
    )
    if (!match || state.dismissedBuiltinMatch === match.id) return undefined
    return match
  })

  const existingMatches = createMemo(() => {
    if (editingProviderID() || !URL.canParse(form.baseURL)) return []
    const url = new URL(form.baseURL)
    if (url.username || url.password || url.search || url.hash) return []
    return (snapshot()?.definitions ?? []).filter((item) => {
      const baseURL = item.definition.settings?.baseURL
      return (
        typeof baseURL === "string" &&
        baseURL.replace(/\/+$/, "") === form.baseURL.trim().replace(/\/+$/, "") &&
        protocolFromPackage(item.definition.package) === effectiveProtocol() &&
        item.providerID !== state.dismissedExistingMatch
      )
    })
  })

  const fingerprint = () =>
    JSON.stringify({
      ...form,
      err: undefined,
      models: form.models.map((model) => ({ ...model, row: undefined, err: undefined })),
      headers: form.headers.map((header) => ({ ...header, row: undefined, err: undefined })),
      targetPath: state.targetPath,
    })

  const dirty = () => state.initialized && !completed() && state.clean !== fingerprint()

  createEffect(() => {
    if (!state.initialized || !dirty()) return
    setState("offerDraft", false)
    const safeURL = (value: string) => {
      if (!URL.canParse(value)) return ""
      const url = new URL(value)
      return url.username || url.password || url.search || url.hash ? "" : value
    }
    setDraft(
      "value",
      reconcile({
        providerID: form.providerID,
        name: form.name,
        baseURL: safeURL(form.baseURL),
        protocol: form.protocol,
        credentialAction: form.credentialAction,
        credentialID: form.credentialID,
        credentialLabel: form.credentialLabel,
        editingConnection: state.editingConnection,
        envNames: form.envNames,
        existingProviderID: state.existingProviderID,
        newConnection: state.newConnection,
        targetPath: state.targetPath,
        expectedDigest: state.expectedDigest,
        models: form.models.map((model) => ({
          id: model.id,
          configID: model.configID,
          ...toModelOverrides(model.fields),
          priceRows: model.fields.pricing.tiers.length
            ? model.fields.pricing.tiers.map((tier) => ({
                tierSize: tier.tierSize,
                input: tier.input,
                output: tier.output,
                cacheRead: tier.cacheRead,
                cacheWrite: tier.cacheWrite,
              }))
            : undefined,
        })),
        headers: form.headers.map((header) => ({
          key: header.key,
          configKey: header.configKey,
          redacted: header.redacted,
        })),
        discovery: form.discovery && { ...form.discovery, listURL: safeURL(form.discovery.listURL) },
      }),
    )
  })

  function clearDraft() {
    setState("offerDraft", false)
    setDraft("value", undefined)
    return flushDraft()
  }

  const leave = (action = () => dialog.close(dialogID)) => {
    if (state.saving || state.confirming) return
    if (!dirty() || pending() || completed()) return action()
    setState("confirming", true)
    const confirmationID = crypto.randomUUID()
    void dialog.push(
      () => {
        return (
          <Dialog>
            <DialogHeader>
              <DialogTitle>{language.t("provider.custom.discard.title")}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <p class="px-5 pb-4 text-13-regular text-text-base">
                {language.t("provider.custom.discard.description")}
              </p>
              <div class="flex flex-wrap gap-2 px-5 pb-5">
                <Button variant="neutral" onClick={() => dialog.close(confirmationID)}>
                  {language.t("provider.custom.discard.keep")}
                </Button>
                <Button
                  variant="contrast"
                  onClick={() => {
                    void clearDraft()
                    dialog.close(confirmationID)
                    action()
                  }}
                >
                  {language.t("provider.custom.discard.confirm")}
                </Button>
              </div>
            </DialogBody>
          </Dialog>
        )
      },
      () => setState("confirming", false),
      confirmationID,
    )
  }

  const dismiss = useModelFieldDismiss(() => {
    leave()
    return false
  })
  props.setBack?.(() => leave(props.onBack))

  const sharedDestination = createMemo(() => destination(form.baseURL, effectiveProtocol(), form.headers))
  const listURL = () => form.discovery?.listURL.trim() ?? ""
  const listDestination = createMemo(() => {
    if (!URL.canParse(listURL())) return undefined
    const url = new URL(listURL())
    return url.origin + url.pathname
  })
  const sharedChanged = createMemo(() => {
    const source = state.source
    if (!source) return false
    const saved = source.definition
    const url = Predicate.isString(saved.settings?.baseURL) ? saved.settings.baseURL : ""
    return sharedDestination() !== destination(url, protocolFromPackage(saved.package), savedHeaders(source))
  })
  const reviewDestination = () =>
    !locked() &&
    !completed() &&
    (sharedChanged() || listURL() !== (authored()?.definition.discovery?.list?.url ?? "") || state.keyCleared)
  const awaitingConfirmation = () => reviewDestination() && !state.destinationConfirmed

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

  const modelCount = createMemo(() => new Set(form.models.map((model) => model.id.trim()).filter(Boolean)).size)

  const modelList = () =>
    state.preview ??
    (storedSource() ? discovery.get(form.providerID.trim(), state.connection, scope.location) : undefined)

  // Keep only checked IDs across a protocol change. Capabilities must come from the new inventory.
  createEffect(
    on(
      () => [
        sdk.api,
        form.providerID,
        destination(form.baseURL, undefined, form.headers),
        listURL(),
        connectionKey(),
        state.targetPath,
      ],
      () => setState("protocolSelection", undefined),
      { defer: true },
    ),
  )
  createEffect(
    on(
      () => modelList()?.inventory,
      (inventory) => {
        const selected = state.protocolSelection
        const list = modelList()
        if (!inventory || !selected || list?.status.phase !== "ready") return
        setState({
          candidateSelection: list.candidates.filter((model) => selected.includes(model.id)).map((model) => model.id),
          protocolSelection: undefined,
        })
      },
    ),
  )

  const managedModel = (model: EditableModel) =>
    modelList()?.managed.find(
      (item) => item.ref.id === (model.configID ?? model.id.trim()) && item.modelID === model.id.trim(),
    )

  const seedCurrent = (model: EditableModel) => {
    const identity = modelList()?.status.identity
    return (
      model.seed !== undefined &&
      model.seedModelID === model.id.trim() &&
      identity !== undefined &&
      sameSource(model.seed.identity, identity)
    )
  }

  const origin = (value: string | undefined) => (value ? language.t("provider.model.origin." + value) : undefined)

  const candidateAdded = (id: string, refs: ProviderDiscoveryRead["candidates"][number]["managedRefs"]) =>
    form.models.some(
      (model) =>
        model.seedState !== "missing" &&
        (!model.seed || seedCurrent(model)) &&
        (model.id.trim() === id || refs.some((ref) => ref.id === (model.configID ?? model.id.trim()))),
    )

  const candidates = () =>
    modelList()?.candidates.filter((candidate) =>
      `${candidate.id} ${candidate.metadata.name ?? ""}`.toLowerCase().includes(state.query.trim().toLowerCase()),
    ) ?? []

  const discoveryOptions = () => [
    { key: "active", label: language.t("provider.discovery.activeConnection"), connection: undefined },
    { key: "none", label: language.t("provider.discovery.noAuthentication"), connection: undefined },
    ...connectionOptions(state.source?.connections ?? []),
  ]

  const connectionKey = () => (state.connection ? connectionRefKey(state.connection) : state.discoveryAuth)

  const completed = () => {
    if (state.confirmed) return true
    const result = state.result

    if (!result || (result.definition.status !== "saved" && result.definition.status !== "unchanged")) return false
    const adopted =
      result.info && connectionDefinition(result.info, result.connection ?? state.editingConnection).definition.adoption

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

  const keyDisabled = () => state.saving || state.loading || (locked() && !needsKey() && !state.error)
  createEffect(() => {
    if (!form.apiKey || keyDisabled()) setState("showKey", false)
  })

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
      () => [sharedDestination(), listURL()],
      () => {
        setState("destinationConfirmed", false)
        if (!state.initialized || locked()) return
        if (form.apiKey) {
          setForm("apiKey", "")
          setState("keyCleared", true)
        }
        setForm("headers", (header) => CREDENTIAL_HEADER.test(header.key.trim()), "value", "")
      },
      { defer: true },
    ),
  )
  createEffect(
    on(
      () => [sdk.api, sourceFingerprint(), connectionKey(), state.expectedDigest],
      () => {
        discardPreview()
        setState("probes", reconcile({}))
      },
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

  function initialize(source: ProviderDefinitionInfo, selected = state.editingConnection) {
    const active = source.activeConnection
    const pending = [
      source.definition.adoption,
      ...Object.values(source.definition.connections ?? {}).map((item) => item.adoption),
    ].filter((item) => item && item.phase !== "ready" && item.credentialID !== undefined)
    const recovering = pending.length === 1 ? pending[0]?.credentialID : undefined
    const connection = state.newConnection
      ? undefined
      : (selected ??
        (recovering ? { type: "credential" as const, id: recovering } : active ? connectionRef(active) : undefined))
    setState({ source, editingConnection: connection, connection, keyCleared: false, destinationConfirmed: false })
    const info = connectionDefinition(source, connection)

    const modelRows = Object.entries(info.definition.models ?? {}).map(([id, model]) => ({
      ...editableModel(),
      configID: id,
      id: model.modelID ?? id,

      seed: model.seed,
      seedModelID: model.modelID ?? id,
      fields: createModelOverrideDraft(
        model.name ?? "",
        modelOverridesFromDefinition(model, protocolFromPackage(info.definition.package)),
      ),
    }))

    const headerRows = savedHeaders(info).map((header) => ({ ...headerRow(), ...header }))

    setForm(
      reconcile({
        providerID: info.providerID,
        name: info.definition.name ?? info.providerID,
        baseURL: Predicate.isString(info.definition.settings?.baseURL) ? info.definition.settings.baseURL : "",
        protocol: editableProtocolFromPackage(info.definition.package),
        credentialAction: state.newConnection
          ? "create"
          : info.definition.adoption?.phase !== "ready" && info.definition.adoption
            ? info.definition.adoption.credentialAction
            : "keep",
        credentialID:
          info.definition.adoption?.credentialID ?? (connection?.type === "credential" ? connection.id : ""),
        credentialLabel: state.newConnection
          ? nextConnectionLabel(info)
          : (info.definition.adoption?.credentialLabel ??
            info.connections.flatMap((item) =>
              item.type === "credential" && connection?.type === "credential" && item.id === connection.id
                ? [item.label]
                : [],
            )[0] ??
            ""),
        envNames: info.definition.env?.join(", ") ?? "",
        apiKey: "",
        models: modelRows,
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

  function nextConnectionLabel(info?: ProviderDefinitionInfo) {
    const labels = new Set(info?.connections.flatMap((item) => (item.type === "credential" ? [item.label] : [])))
    const index = Array.from({ length: labels.size + 1 }, (_, index) => index + 1).find(
      (index) => !labels.has(language.t("provider.model.connection", { connection: String(index) })),
    )!
    return language.t("provider.model.connection", { connection: String(index) })
  }

  function addToExisting(info: ProviderDefinitionInfo) {
    const key = form.apiKey
    const label = form.credentialLabel?.trim()
    const models = form.models.filter((model) => !emptyModel(model))
    // Apply the draft and the saved target together so a changed tenant or list URL clears the draft key.
    batch(() => {
      setState({
        existingProviderID: info.providerID,
        newConnection: true,
        targetPath: info.target?.path,
        expectedDigest: info.target?.digest,
      })
      initialize(info)
      setForm("apiKey", key)
      if (label) setForm("credentialLabel", label)
      if (models.length) setForm("models", reconcile(models))
    })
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
    setState({
      fetching: false,
      preview: undefined,
      previewError: undefined,
      candidateSelection: [],
      collapsedCandidates: false,
      query: "",
    })
  }

  function adoptSeeds(info: ProviderDefinitionInfo) {
    setForm(
      "models",
      produce((rows) =>
        rows.forEach((model) => {
          const id = model.configID ?? model.id.trim()
          const saved = connectionDefinition(info, state.editingConnection).definition.models?.[id]

          if (!saved || model.id.trim() !== (saved.modelID ?? id)) return
          model.seed = saved.seed
          model.seedModelID = saved.modelID ?? id
          model.seedState = undefined
        }),
      ),
    )
  }

  function previewDefinition(patch: ProviderDefinitionSaveInput["patch"]): ProviderDiscoveryPreviewInput["definition"] {
    const selected = target()
    if (!state.source?.target || !selected || form.credentialAction === "create")
      return { type: "new", definition: patch.set ?? {} }
    const connection = state.editingConnection

    return {
      type: "stored",
      target: { scope: selected.scope, path: selected.path },
      expectedDigest: state.expectedDigest !== undefined ? state.expectedDigest : selected.digest,
      patch: connection
        ? {
            set: { ...patch.set, models: undefined, discovery: undefined },
            unset: patch.unset?.filter((path) => path[0] !== "models" && path[0] !== "discovery"),
          }
        : patch,
      ...(connection
        ? {
            connection,
            connectionPatch: connectionPatch(state.source, connection, patch, "preserve"),
          }
        : {}),
    }
  }

  function validate(intent?: "preview", models = form.models) {
    const output = validateCustomProvider({
      intent,
      form: { ...form, models: models.map((model) => ({ ...model, ...toModelOverrides(model.fields) })) },
      protocol: effectiveProtocol(),
      t: language.t,
      existingProviderIDs: new Set(snapshot()?.definitions.map((item) => item.providerID) ?? []),
      editingProviderID: editingProviderID() ?? state.request?.providerID,
      addingKey: addingKey(),
      definition: authored()?.definition,
      redactedPaths: state.source?.redactedPaths,
    })

    if (intent === "preview") return output

    const errors = models.map((model, index) => {
      const err = output.models[index]

      if (validatePriceTiers(model.fields.pricing.tiers, language.t).valid) return err

      return { ...err, cost: language.t("provider.model.override.invalidCost") }
    })

    return { ...output, models: errors, result: errors.some((err) => err.cost) ? undefined : output.result }
  }

  async function fetchModels() {
    if (locked() || state.loading || state.fetching || awaitingConfirmation()) return

    const output = validate("preview")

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
      const credential = previewCredential(result)
      const definition = previewDefinition({ set: result.definition, unset: result.unset })

      const response = await api.provider.discovery.preview(
        { providerID: result.providerID, definition, credential, location: scope.location },
        { signal: controller.signal },
      )

      if (!fresh()) return
      setState("preview", response.data)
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
    proofID: inventory.proofID,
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
        const empty = rows.filter(emptyModel)
        empty.forEach((model) => rows.splice(rows.indexOf(model), 1))
        candidates.forEach((candidate) => {
          const seed = candidateSeed(inventory, candidate)
          const existing = rows.find((model) => model.id.trim() === candidate.id)

          if (existing) {
            setState("probes", existing.row, undefined)
            existing.seed = seed
            existing.seedModelID = candidate.id
            existing.seedState = "draft"

            return
          }

          rows.push({
            ...editableModel(),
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

  const filteredCandidates = () =>
    candidates().filter((candidate) => !candidateAdded(candidate.id, candidate.managedRefs))

  const selectedCandidates = () =>
    modelList()?.candidates.filter(
      (candidate) =>
        state.candidateSelection.includes(candidate.id) && !candidateAdded(candidate.id, candidate.managedRefs),
    ) ?? []

  const toggleFilteredCandidates = () => {
    const ids = filteredCandidates().map((candidate) => candidate.id)
    const selected = ids.every((id) => state.candidateSelection.includes(id))
    setState(
      "candidateSelection",
      selected
        ? state.candidateSelection.filter((id) => !ids.includes(id))
        : [...new Set([...state.candidateSelection, ...ids])],
    )
  }

  const addSelectedCandidates = () => {
    const inventory = modelList()?.inventory
    if (!inventory) return
    addCandidates(inventory, selectedCandidates())
    setState({ candidateSelection: [], collapsedCandidates: true, query: "" })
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
        const empty = rows.filter(emptyModel)
        empty.forEach((model) => rows.splice(rows.indexOf(model), 1))
        ids.forEach((id) => {
          if (rows.some((model) => model.id.trim() === id)) return
          rows.push({ ...editableModel(), id })
        })
      }),
    )
    setState({ manualInput: "", manualOpen: false })
  }

  const previewCredential = (result: NonNullable<ReturnType<typeof validateCustomProvider>["result"]>) =>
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
    if (!model || locked() || state.loading || awaitingConfirmation()) return
    const row = model.row
    const catalogID = (model.configID ?? model.id.trim()).trim()
    if (!catalogID) return
    const output = validate("preview")
    setForm("err", output.err)
    output.headers.forEach((error, headerIndex) => setForm("headers", headerIndex, "err", error))
    if (!output.result) return
    const modelOutput = validate(undefined, [model])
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
    const definition = previewDefinition({
      set: { ...output.result.definition, models: { [catalogID]: modelDefinition } },
      unset,
    })
    setState("probes", row, { loading: true, result: undefined })
    // A source or model change drops this row's test, even if a new test is already running.
    const request = state.probes[row]
    const fresh = () => lifetime.active && state.probes[row] === request
    try {
      const response = await sdk.api.provider.definition.probe({
        location: scope.location,
        providerID: output.result.providerID,
        definition,
        credential: previewCredential(output.result),
        modelID: catalogID,
      })
      if (!fresh()) return
      setState("probes", row, { loading: false, result: response.data })
    } catch (error) {
      if (!fresh()) return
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
      if (state.candidateSelection.length) setState("protocolSelection", [...state.candidateSelection])
      setForm("protocol", protocol)
      setForm("err", "baseURL", undefined)
      setForm(
        "models",
        produce((models) =>
          models.forEach((model) => {
            if (model.fields.thinkingMode !== "custom") return
            model.err.thinking = validateThinkingLevels(
              protocol,
              model.fields.thinkingLevels,
              model.fields.thinkingValues,
              language.t,
              model.fields.customLevelProtocols,
            )
          }),
        ),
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

  async function showModels(providerID: string, ids: readonly string[], api: typeof sdk.api, generation: number) {
    await global.models.ready.promise

    if (!current(api, generation)) return
    const existing = new Set(global.models.store.user.map((model) => model.providerID + ":" + model.modelID))
    global.models.show(ids.flatMap((id) => (existing.has(providerID + ":" + id) ? [] : [{ providerID, modelID: id }])))
  }

  function restoreDraft() {
    const saved = draft.value
    const list = snapshot()
    if (!saved || !list) return
    setState("offerDraft", false)
    const connection =
      saved.editingConnection ??
      (saved.credentialID ? { type: "credential" as const, id: saved.credentialID } : undefined)
    const source = list.definitions.find(
      (item) =>
        item.providerID === (saved.existingProviderID ?? editingProviderID()) && item.target?.path === saved.targetPath,
    )
    if (source) setState("source", source)
    setState({
      existingProviderID: saved.existingProviderID,
      newConnection: saved.newConnection ?? state.newConnection,
      targetPath: saved.targetPath ?? state.targetPath,
      expectedDigest: saved.expectedDigest !== undefined ? saved.expectedDigest : state.expectedDigest,
      editingConnection: connection,
      connection,
    })
    setForm(
      reconcile({
        ...saved,
        protocol: saved.protocol,
        apiKey: "",
        models: saved.models.map((model) => {
          const fields = createModelOverrideDraft(model.name, model.overrides)

          if (model.priceRows) fields.pricing.tiers = model.priceRows.map(createPriceTierRow)

          return { ...editableModel(), id: model.id, configID: model.configID, fields }
        }),
        headers: saved.headers.map((header) => ({ ...headerRow(), ...header })),
        err: {},
      }),
    )
  }

  async function load(api = sdk.api, rebase = false) {
    const generation = ++lifetime.generation
    setState({ loading: true, error: undefined })

    try {
      await draftReady.promise
      if (!current(api, generation)) return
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
      const providerID = state.request?.providerID ?? editingProviderID()
      const path = state.request?.target.path ?? state.targetPath

      const info = list.definitions.find(
        (item) => item.providerID === providerID && (!path || item.target?.path === path),
      )

      if (!state.initialized) {
        if (editingProviderID() && info) initialize(info)
        setState(
          "targetPath",
          info?.target?.path ??
            state.targetPath ??
            list.targets.find((item) => item.scope === "global" && item.preferred && item.writable)?.path ??
            list.targets.find((item) => item.scope === "global" && item.writable)?.path,
        )

        if (editingProviderID() && info) setState("sourceFingerprint", sourceFingerprint())
        setState("expectedDigest", target()?.digest)
        setState("clean", fingerprint())
        if (props.providerID) restoreDraft()
        if (!props.providerID && draft.value) setState("offerDraft", true)
        setState("initialized", true)
      }
      if (rebase) {
        setState({ source: info, expectedDigest: target()?.digest })
      }

      const adopted = info && connectionDefinition(info, state.editingConnection).definition.adoption
      if (state.request && info && adopted?.submissionID === state.request.submissionID) {
        setState("source", info)
        adoptSeeds(info)

        if (adopted.phase !== "ready") {
          const request = state.request
          const saved = adopted
          setState("request", {
            ...request,
            credential:
              saved.credentialAction === "create" && request.credential.type === "create"
                ? { ...request.credential, label: saved.credentialLabel, activate: saved.activate }
                : request.credential,
          })
        }

        if (adopted.phase === "ready") {
          setState({ request: undefined, confirmed: true })
          await clearDraft()
          await showModels(info.providerID, adopted.addedModelIDs, api, generation)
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
    leave(() => {
      setState({ targetPath: item.path, expectedDigest: item.digest })
      const info = snapshot()?.definitions.find(
        (entry) => entry.providerID === editingProviderID() && entry.target?.path === item.path,
      )
      if (info) initialize(info)
      setState("clean", fingerprint())
    })
  }

  const addModel = () => {
    const row = editableModel()
    setState("allModels", true)
    setForm("models", form.models.length, row)
    queueMicrotask(() => modelInputs.get(row.row)?.focus())
  }

  const removeModel = (index: number) => {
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
    if (key === "baseURL")
      setState({
        dismissedBaseURLSuggestion: undefined,
        dismissedBuiltinMatch: undefined,
        dismissedExistingMatch: undefined,
      })
    if (!editingProviderID() && !state.manualID && (key === "name" || key === "baseURL")) {
      setForm(
        "providerID",
        suggestProviderID(form.name, form.baseURL, new Set(snapshot()?.definitions.map((entry) => entry.providerID))),
      )
      setForm("err", "providerID", undefined)
    }
    if (key === "credentialLabel") return
    setForm("err", key, undefined)
  }

  const setModel = (index: number, key: "id" | "name", value: string) =>
    batch(() => {
      if (key === "id") setState("probes", form.models[index].row, undefined)

      if (key === "id") setForm("models", index, "id", value)

      if (key === "name") setForm("models", index, "fields", "name", value)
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
      if (action === "create") setForm("credentialLabel", nextConnectionLabel(state.source))
      if (form.credentialAction === "create") {
        const selected = connections().find((item) => item.id === form.credentialID)
        setForm("credentialLabel", selected?.label ?? "")
      }
      setForm("credentialAction", action)
      setForm("apiKey", "")
      setForm("err", "apiKey", undefined)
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

    if (state.saving || state.loading || completed() || awaitingConfirmation()) return
    const selected = target()

    if (!selected?.writable) return

    const output = validate()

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
      Match.when("use", () => ({ type: "keep" as const })),
      Match.when("create", () => ({
        type: "create" as const,
        key: result.key,
        label: prior?.credentialLabel ?? (form.credentialLabel?.trim() || nextConnectionLabel(state.source)),
        activate: prior?.activate ?? (state.source?.connections.length ? false : undefined),
      })),
      Match.when("keep", () => ({ type: "keep" as const })),
      Match.exhaustive,
    )

    const editingConnection =
      action === "create" && !prior
        ? undefined
        : action === "use"
          ? { type: "credential" as const, id: result.credentialID }
          : state.editingConnection
    const scoped = editingConnection !== undefined || credential.type === "create"
    const patch = { set: result.definition, unset: result.unset }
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
          expectedDigest: state.expectedDigest !== undefined ? state.expectedDigest : selected.digest,
          patch: prior
            ? {}
            : scoped
              ? {
                  set: { ...result.definition, models: undefined, discovery: undefined },
                  unset: result.unset.filter((path) => path[0] !== "models" && path[0] !== "discovery"),
                }
              : patch,
          ...(scoped
            ? {
                connection: editingConnection,
                connectionPatch: prior ? {} : connectionPatch(state.source, editingConnection, patch, "explicit"),
              }
            : {}),
          credential,
        }

    const api = sdk.api
    const generation = lifetime.generation
    setState({ saving: true, request, error: undefined, result: undefined })

    try {
      const response = await api.provider.definition.save({ ...request, location: scope.location })

      if (!current(api, generation)) return
      setState("result", response.data)
      if (response.data.connection) setState("editingConnection", response.data.connection)

      if (response.data.info && response.data.definition.status !== "conflict") {
        setState("source", response.data.info)

        if (response.data.definition.status === "saved" || response.data.definition.status === "unchanged")
          adoptSeeds(response.data.info)
      }

      const saved =
        response.data.info &&
        connectionDefinition(response.data.info, response.data.connection ?? editingConnection).definition.adoption

      if (saved?.phase !== "ready" && saved?.credentialAction === "create" && request.credential.type === "create")
        setState("request", {
          ...request,
          credential: { ...request.credential, label: saved.credentialLabel, activate: saved.activate },
        })

      if (response.data.definition.status === "failed" || response.data.definition.status === "conflict") {
        setState("request", undefined)

        if (response.data.definition.status === "conflict" || !saved)
          setState("error", response.data.definition.message ?? language.t("provider.custom.status.failed"))

        return
      }

      if (saved?.phase !== "ready") return
      setState("request", undefined)
      await clearDraft()
      await showModels(response.data.providerID, response.data.addedModelIDs, api, generation)

      if (!current(api, generation)) return
      await refreshCatalog()

      if (!current(api, generation)) return
      props.onSaved?.(response.data.providerID)

      if (response.data.catalog.status !== "ready" || state.error) return
      dialog.close(dialogID)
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
    if (error.kind === "network" && error.httpStatus === undefined) return language.t("provider.discovery.network")
    if (
      error.httpStatus !== undefined &&
      error.httpStatus !== 404 &&
      !error.message.includes(String(error.httpStatus))
    ) {
      return `${error.message} (${language.t("provider.discovery.httpStatus", { status: error.httpStatus })})`
    }
    return error.message
  }

  return (
    <div class="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
      <form
        onSubmit={(event) => void save(event)}
        class="flex min-w-0 flex-col gap-6 px-2.5 pb-6 [&_[data-slot=input-label]]:!text-v2-text-text-base [&_[data-slot=input-description]]:text-12-regular [&_[data-slot=input-description]]:text-text-base"
      >
        <Show when={state.offerDraft && !state.loading}>
          <div class="flex flex-wrap items-center gap-2 text-13-regular text-text-base">
            <p class="min-w-0 flex-1">{language.t("provider.custom.draft.available")}</p>
            <Button type="button" size="small" variant="neutral" onClick={restoreDraft}>
              {language.t("provider.custom.draft.restore")}
            </Button>
            <Button type="button" size="small" variant="ghost" onClick={() => void clearDraft()}>
              {language.t("provider.custom.draft.discard")}
            </Button>
          </div>
        </Show>
        <Show when={state.error}>
          <div role="alert" class="flex flex-col gap-2 text-13-regular text-text-base">
            <span>{state.error}</span>
            <Button
              type="button"
              size="small"
              variant="ghost"
              onClick={() => void load(sdk.api, true)}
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
          <div class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField
              label={language.t("provider.custom.field.name.label")}
              placeholder={
                (!editingProviderID() && URL.parse(form.baseURL)?.hostname) ||
                language.t("provider.custom.field.name.placeholder")
              }
              description={editingProviderID() ? undefined : language.t("provider.custom.description.native")}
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
              dir="ltr"
              onChange={(v) => setField("providerID", v)}
              validationState={form.err.providerID ? "invalid" : undefined}
              error={form.err.providerID}
              disabled={editingProviderID() !== undefined || locked() || state.loading}
            />
          </div>

          <div class="flex flex-col gap-2">
            <TextField
              autofocus={!props.modelID && (props.autofocus ?? true)}
              label={language.t("provider.custom.field.baseURL.label")}
              placeholder={language.t("provider.custom.field.baseURL.placeholder")}
              dir="ltr"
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
                          onClick={() => leave(() => onSelect()(match().id))}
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
            <For each={existingMatches()}>
              {(match) => (
                <div
                  role="status"
                  class="flex flex-col gap-2 rounded-md border border-border-weak p-3 text-12-regular text-text-base"
                >
                  <p>
                    {language.t("provider.custom.existing.message", {
                      provider: match.definition.name ?? match.providerID,
                    })}
                  </p>
                  <div class="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="small"
                      variant="neutral"
                      disabled={!match.target?.writable || locked() || state.loading}
                      onClick={() => addToExisting(match)}
                    >
                      {language.t("provider.custom.existing.add")}
                    </Button>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      onClick={() => setState("dismissedExistingMatch", match.providerID)}
                    >
                      {language.t("provider.custom.existing.separate")}
                    </Button>
                  </div>
                </div>
              )}
            </For>
          </div>

          <div class="flex flex-col gap-2">
            <Show
              when={form.credentialAction === "create" || (!editingProviderID() && form.credentialAction !== "use")}
              fallback={
                <div class="flex min-w-0 flex-col gap-2">
                  <Show when={editingProviderID()}>
                    <span class="text-13-medium text-text-base">
                      {language.t("provider.custom.field.apiKey.label")}
                    </span>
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
                          {language.t("provider.custom.credential.create")}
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
                description={
                  addingKey()
                    ? language.t("provider.custom.credential.create.description")
                    : language.t("provider.custom.field.apiKey.description")
                }
                validationState={form.err.apiKey ? "invalid" : undefined}
                error={form.err.apiKey}
                value={form.apiKey}
                onChange={(v) => setField("apiKey", v)}
                type={state.showKey ? "text" : "password"}
                dir="ltr"
                autocomplete="new-password"
                spellcheck={false}
                autocapitalize="none"
                autocorrect="off"
                disabled={keyDisabled()}
                trailingAction={
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    icon={state.showKey ? "outline-eye-slash" : "outline-eye"}
                    class="me-1 shrink-0 self-center"
                    disabled={!form.apiKey || keyDisabled()}
                    onClick={() => setState("showKey", (shown) => !shown)}
                  >
                    {language.t(
                      state.showKey ? "provider.custom.field.apiKey.hide" : "provider.custom.field.apiKey.show",
                    )}
                  </Button>
                }
              />
              <Show when={editingProviderID() && !state.newConnection && form.credentialAction === "create"}>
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
                label={language.t("provider.custom.credential.connectionName")}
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
                    if (!item || !state.source) return
                    initialize(state.source, { type: "credential", id: item.id })
                  }}
                  disabled={locked() || state.loading}
                  invalid={Boolean(form.err.credentialID)}
                  placeholder={language.t("provider.custom.credential.choose")}
                  aria-label={language.t("provider.custom.credential.choose")}
                />
                <Show when={form.err.credentialID}>
                  <span class="text-12-regular text-text-error">{form.err.credentialID}</span>
                </Show>
                <Show when={editingProviderID()}>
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
                {(protocol) => (
                  <label class="relative flex min-w-0">
                    <input
                      type="radio"
                      name={protocolGroup}
                      value={protocol}
                      checked={form.protocol === protocol}
                      onChange={() => setProtocol(protocol)}
                      disabled={locked() || state.loading}
                      aria-label={language.t("provider.custom.protocol.card." + protocol)}
                      aria-describedby={protocolGroup + "-" + protocol}
                      class="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                    />
                    <span
                      class="flex min-w-0 flex-1 flex-col justify-center gap-1 rounded-md border px-3 py-2 transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-v2-border-border-focus peer-disabled:opacity-50"
                      classList={{
                        "border-v2-border-border-focus bg-v2-background-bg-layer-02": form.protocol === protocol,
                        "border-v2-border-border-base peer-enabled:peer-hover:bg-v2-overlay-simple-overlay-hover":
                          form.protocol !== protocol,
                      }}
                    >
                      <span class="flex min-w-0 items-center justify-between gap-2 text-13-medium text-text-strong">
                        <bdi dir="ltr">{language.t("provider.custom.protocol.card." + protocol)}</bdi>
                        <Show when={form.protocol === protocol}>
                          <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
                        </Show>
                      </span>
                      <bdi
                        id={protocolGroup + "-" + protocol}
                        dir="ltr"
                        class="min-w-0 font-mono text-12-regular text-text-base [overflow-wrap:anywhere]"
                      >
                        {language.t("provider.custom.protocol.endpoint." + protocol)}
                      </bdi>
                    </span>
                  </label>
                )}
              </For>
            </div>
            <Show
              when={
                form.apiKey ||
                form.headers.some((row) => row.value && CREDENTIAL_HEADER.test(row.key.trim())) ||
                modelList()?.inventory
              }
            >
              <p class="text-12-regular text-text-weak">{language.t("provider.custom.protocol.changeHint")}</p>
            </Show>
            <Show when={state.source?.definition.package && !form.protocol}>
              <p class="text-12-regular text-text-weak break-all">
                {language.t("provider.custom.protocol.existing", { package: state.source?.definition.package ?? "" })}
              </p>
            </Show>
          </div>
          <Show when={reviewDestination()}>
            <div class="flex flex-col gap-2 text-13-regular text-text-base" role="status">
              <Show when={state.keyCleared && !form.apiKey.trim()}>
                <p>{language.t("provider.custom.destination.cleared")}</p>
              </Show>
              <Show when={sharedChanged()}>
                <p>{language.t("provider.custom.destination.shared", { provider: form.name || form.providerID })}</p>
                <ul class="list-disc ps-5 break-words">
                  <For each={connectionOptions(state.source?.connections ?? [])}>{(item) => <li>{item.label}</li>}</For>
                </ul>
              </Show>
              <Show when={listDestination()}>
                <p class="break-all" dir="ltr">
                  {listDestination()}
                </p>
              </Show>
              <Checkbox
                checked={state.destinationConfirmed}
                onChange={(checked) => setState("destinationConfirmed", checked)}
              >
                {language.t("provider.custom.destination.confirm")}
              </Checkbox>
            </div>
          </Show>
        </section>

        <details
          class="min-w-0 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 p-3"
          open={
            !!form.err.credentialID ||
            !!form.err.discoveryURL ||
            form.headers.some((row) => !!row.err.key || !!row.err.value)
          }
        >
          <summary class="text-14-medium text-text-strong">{language.t("provider.custom.advanced.title")}</summary>
          <div class="mt-3 flex flex-col gap-4">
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
                  (Boolean(form.apiKey.trim()) || form.credentialAction === "use" || editingProviderID() !== undefined)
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
                  options={discoveryOptions()}
                  current={discoveryOptions().find((item) => item.key === connectionKey())}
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

        <section
          class="flex min-w-0 flex-col gap-4 border-t border-border-weak-base pt-4"
          aria-label={language.t("provider.custom.models.label")}
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex min-w-0 flex-col gap-0.5">
              <div class="flex flex-wrap items-baseline gap-2">
                <h2 class="text-14-medium text-text-strong">{language.t("provider.custom.models.label")}</h2>
                <Show when={modelCount()}>
                  <span role="status" class="text-12-regular text-text-base">
                    {language.plural("provider.custom.models.count", modelCount())}
                  </span>
                </Show>
              </div>
              <p class="text-12-regular text-text-weak">{language.t("provider.custom.models.description")}</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="small"
                variant="neutral"
                onClick={() => void fetchModels()}
                disabled={
                  locked() ||
                  state.loading ||
                  state.fetching ||
                  awaitingConfirmation() ||
                  form.discovery?.enabled === false
                }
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
                <Show when={list().inventory && state.collapsedCandidates}>
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    class="self-start"
                    onClick={() => setState("collapsedCandidates", false)}
                  >
                    {language.t("provider.discovery.show")}
                  </Button>
                </Show>
                <Show when={list().inventory && !state.collapsedCandidates}>
                  <div class="flex min-w-0 flex-col gap-3 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 p-3">
                    <p class="text-12-regular text-text-weak">
                      {language.plural("provider.discovery.threshold.large", list().candidates.length)}
                    </p>
                    <TextField
                      label={language.t("provider.discovery.search")}
                      type="search"
                      value={state.query}
                      onChange={(value) => setState("query", value)}
                      disabled={locked()}
                    />
                    <div class="flex max-h-52 flex-col gap-3 overflow-y-auto pe-1">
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
                              <div class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3">
                                <Checkbox
                                  checked={added() || state.candidateSelection.includes(candidate.id)}
                                  disabled={locked() || state.loading || added()}
                                  onChange={(checked) =>
                                    setState(
                                      "candidateSelection",
                                      checked
                                        ? [...state.candidateSelection, candidate.id]
                                        : state.candidateSelection.filter((id) => id !== candidate.id),
                                    )
                                  }
                                >
                                  <span class="flex min-w-0 flex-col gap-1">
                                    <bdi class="text-13-medium text-text-base break-all">
                                      {candidate.metadata.name || candidate.id}
                                    </bdi>
                                    <Show when={candidate.metadata.name && candidate.metadata.name !== candidate.id}>
                                      <bdi dir="ltr" class="text-12-regular text-text-weak break-all">
                                        {candidate.id}
                                      </bdi>
                                    </Show>
                                  </span>
                                </Checkbox>
                                <span class="shrink-0 text-12-regular text-text-weak">
                                  {language.t(
                                    added()
                                      ? "provider.discovery.alreadyAdded"
                                      : "provider.model.quote." + (candidate.metadata.quote?.status ?? "unknown"),
                                  )}
                                </span>
                                <ModelProperties metadata={candidate.metadata} />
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
                    <div class="flex flex-wrap gap-2">
                      <Show when={filteredCandidates().length}>
                        <Button
                          type="button"
                          size="small"
                          variant="neutral"
                          onClick={toggleFilteredCandidates}
                          disabled={locked() || state.loading}
                        >
                          {language.plural(
                            filteredCandidates().every((candidate) => state.candidateSelection.includes(candidate.id))
                              ? "provider.discovery.toggleFiltered.remove"
                              : "provider.discovery.toggleFiltered.add",
                            filteredCandidates().length,
                          )}
                        </Button>
                      </Show>
                      <Show when={selectedCandidates().length}>
                        <Button
                          type="button"
                          size="small"
                          variant="contrast"
                          onClick={addSelectedCandidates}
                          disabled={locked() || state.loading}
                        >
                          {language.plural("provider.discovery.addSelected", selectedCandidates().length)}
                        </Button>
                      </Show>
                    </div>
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
              onCleanup(() => {
                modelInputs.delete(m.row)
                setState("probes", m.row, undefined)
              })
              const overrideCount = () => countModelOverrides("", toModelOverrides(m.fields).overrides)
              createEffect(
                on(
                  () => JSON.stringify(m.fields),
                  () => {
                    setState("probes", m.row, undefined)
                    setForm("models", i(), "err", reconcile({ id: m.err.id, name: m.err.name }))
                  },
                  { defer: true },
                ),
              )
              const managed = createMemo(() => managedModel(m))
              const metadata = () => managed()?.metadata ?? (seedCurrent(m) ? m.seed?.metadata : undefined)
              const unverified = () => m.seedState === "missing" || (m.seed && !seedCurrent(m))
              const probe = () => state.probes[m.row]
              return (
                <div
                  class="flex min-w-0 flex-col gap-3 rounded-md border border-v2-border-border-base p-3"
                  classList={{ hidden: !!props.modelID && !state.allModels && m.configID !== props.modelID }}
                  data-row={m.row}
                >
                  <div class="flex flex-wrap items-start gap-3">
                    <div class="min-w-0 flex-1">
                      <TextField
                        ref={(input: HTMLInputElement) => modelInputs.set(m.row, input)}
                        label={language.t("provider.custom.models.id.label")}
                        placeholder={language.t("provider.custom.models.id.placeholder")}
                        dir="ltr"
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
                        placeholder={
                          (managed()?.origins.name !== "user" && metadata()?.name) ||
                          language.t("provider.custom.models.name.placeholder")
                        }
                        autocomplete="off"
                        value={m.fields.name}
                        description={
                          m.fields.name || managed()?.origins.name !== "user"
                            ? origin(managed()?.origins.name)
                            : undefined
                        }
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
                      disabled={locked() || state.loading}
                      aria-label={language.t("provider.custom.models.remove")}
                    />
                  </div>
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <p class="text-12-regular text-text-base">
                      {language.t(
                        !m.id.trim()
                          ? "provider.custom.models.incomplete"
                          : unverified()
                            ? "provider.discovery.unverified"
                            : m.seed
                              ? "provider.discovery.imported"
                              : "provider.discovery.manual",
                      )}
                      <Show when={managed()}>
                        {(item) => <span> · {language.t("provider.discovery.membership." + item().membership)}</span>}
                      </Show>
                    </p>
                    <div class="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="small"
                        variant="neutral"
                        onClick={() => void probeModel(i())}
                        disabled={
                          locked() ||
                          state.loading ||
                          awaitingConfirmation() ||
                          !m.id.trim() ||
                          Boolean(probe()?.loading)
                        }
                      >
                        {language.t(probe()?.loading ? "provider.custom.probe.running" : "provider.custom.probe.test")}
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
                  <div
                    role="group"
                    aria-label={
                      m.id.trim()
                        ? language.t("provider.model.propertiesFor", { model: m.id.trim() })
                        : language.t("provider.model.overrides")
                    }
                    class="flex min-w-0 flex-col gap-2 border-t border-border-weak-base pt-2"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex flex-wrap items-baseline gap-x-2">
                        <h3 class="text-13-medium text-text-strong">{language.t("provider.model.overrides")}</h3>
                        <Show when={overrideCount() > 0}>
                          <span class="text-12-regular text-text-weak">
                            {language.plural("provider.model.override.summary.count", overrideCount())}
                          </span>
                        </Show>
                      </div>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        disabled={locked() || state.loading || (!overrideCount() && !m.fields.name)}
                        onClick={() => setForm("models", i(), "fields", reconcile(emptyModelOverrideDraft()))}
                      >
                        {language.t("provider.model.restoreAuto")}
                      </Button>
                    </div>
                    <ModelOverrideFields
                      dismiss={dismiss}
                      draft={m.fields}
                      protocol={effectiveProtocol()}
                      original={authored()?.definition.models?.[m.configID ?? m.id.trim()]}
                      metadata={metadata()}
                      origins={managed()?.origins}
                      disabled={locked() || state.loading}
                      fieldErrors={m.err}
                      priceErrors={m.err.cost ? validatePriceTiers(m.fields.pricing.tiers, language.t).errors : []}
                    />
                  </div>
                  <Show when={unverified()}>
                    <p role="status" class="text-12-regular text-text-weak">
                      {language.t(
                        pending() ? "provider.discovery.unverified.pending" : "provider.discovery.unverified.help",
                      )}
                    </p>
                  </Show>
                  <Show when={m.err.cost || m.err.compatibility}>
                    <p role="alert" class="text-12-regular text-text-error">
                      {m.err.cost ?? m.err.compatibility}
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

        <div class="flex flex-wrap items-center gap-2 border-t border-border-weak-base pt-4">
          <Show when={!completed()}>
            <Button
              class="w-auto self-start"
              type="submit"
              size="large"
              variant="contrast"
              disabled={
                state.saving ||
                state.loading ||
                awaitingConfirmation() ||
                !target()?.writable ||
                ((!editingProviderID() || addingKey()) && !modelCount())
              }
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
          <Button type="button" variant="ghost" onClick={() => leave()}>
            {language.t("provider.custom.done")}
          </Button>
        </div>
      </form>
    </div>
  )
}

function savedHeaders(info: ProviderDefinitionInfo) {
  return [
    ...Object.entries(info.definition.headers ?? {}).map(([key, value]) => ({ key, value })),
    ...info.redactedPaths.flatMap((path) => {
      const key = path[1]
      return path.length === 2 && path[0] === "headers" && key !== undefined
        ? [{ key, configKey: key, value: "", redacted: true }]
        : []
    }),
  ]
}

function destination(
  baseURL: string,
  protocol: ProviderProtocol | undefined,
  headers: ReadonlyArray<{ key: string; value: string }>,
) {
  return JSON.stringify([
    baseURL.trim().replace(/\/+$/, ""),
    protocol,
    headers
      .filter((header) => TENANT_HEADER.test(header.key.trim()))
      .map((header) => [header.key.trim().toLowerCase(), header.value.trim()]),
  ])
}
