import type {
  ExecutionSourceCatalogEntry,
  ExecutionSourceConnection,
  ExecutionSourceOptionValue,
  ExecutionSourcePreferences,
  ExecutionSourceSelection,
} from "@omnixa/client/promise"
import { Schema } from "effect"
import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { Persistence } from "@/runtime/persistence/schema"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { useSessionParams } from "@/session/content-context"
import { useWorkspaceLocation } from "@/workspaces/location"
import {
  canAcceptCustomExecutionSourceModel,
  describeExecutionSourceUnavailable,
  executionSourceEffortOf,
  executionSourceSupportedEfforts,
  executionSourceUnsupportedEffort,
  findCatalogEntryForSelection,
  findSelectedModelDescriptor,
  formatExecutionSourceTriggerLabel,
  isExecutionSourceCandidateReady,
  normalizeExecutionSourceOptions,
  resolveActiveExecutionSourceConnection,
  sameExecutionSource,
  sameExecutionSourceConnection,
  validateCustomExecutionSourceModel,
  type ExecutionSourceControl,
  type ExecutionSourceProtectionStatus,
  type ExecutionSourceSendBlockReason,
} from "./execution-source-helpers"

export {
  canAcceptCustomExecutionSourceModel,
  describeExecutionSourceUnavailable,
  executionSourceEffortOf,
  executionSourceSupportedEfforts,
  executionSourceUnsupportedEffort,
  findCatalogEntryForSelection,
  formatExecutionSourceTriggerLabel,
  isExecutionSourceCandidateReady,
  normalizeExecutionSourceOptions,
  resolveActiveExecutionSourceConnection,
  sameExecutionSource,
  sameExecutionSourceConnection,
  validateCustomExecutionSourceModel,
  type ExecutionSourceControl,
  type ExecutionSourceProtectionStatus,
  type ExecutionSourceSendBlockReason,
}

const NativeConnectionSchema = Schema.Struct({
  mode: Schema.Literal("native_default"),
  instanceID: Persistence.optional(Schema.String),
  configProfile: Persistence.optional(Schema.String),
})

const ManagedConnectionSchema = Schema.Struct({
  mode: Schema.Literal("managed"),
  instanceID: Persistence.optional(Schema.String),
  providerID: Schema.String,
  credentialID: Persistence.optional(Schema.String),
  modelID: Persistence.optional(Schema.String),
  baseURL: Persistence.optional(Schema.String),
})

const OptionValueSchema = Schema.Union([Schema.String, Schema.Number, Schema.Boolean, Schema.Null])

const StoredSelectionSchema = Schema.Struct({
  source: Schema.String,
  contributionID: Persistence.optional(Schema.String),
  connection: Persistence.optional(Schema.Union([NativeConnectionSchema, ManagedConnectionSchema])),
  model: Persistence.optional(Schema.String),
  modelProvider: Persistence.optional(Schema.String),
  options: Persistence.optional(Schema.Record(Schema.String, OptionValueSchema)),
})

const ExecutionSourceStoreSchema = Persistence.struct({
  targets: Persistence.record(Persistence.fallback(Schema.UndefinedOr(StoredSelectionSchema), () => undefined)),
})

export function createExecutionSourceSelection(options?: { draftID?: string }): ExecutionSourceControl {
  const data = useData()
  const serverSDK = useServerSDK()
  const location = useWorkspaceLocation()
  const params = useSessionParams()
  const [syncing, setSyncing] = createSignal(false)
  const [catalogError, setCatalogError] = createSignal<string | undefined>(undefined)
  const [protectionSync, setProtectionSync] = createSignal<{
    readonly sessionID?: string
    readonly owner?: unknown
    readonly status: "idle" | "checking" | "error"
  }>({ status: "idle" })
  let disposed = false
  let generation = 0
  let protectionGeneration = 0

  onCleanup(() => {
    disposed = true
    generation += 1
    protectionGeneration += 1
  })

  const [store, setStore, _, storageReady] = persisted(
    Persist.serverGlobal(serverSDK.scope, "execution-source.selection.v1"),
    ExecutionSourceStoreSchema,
    { targets: {} },
  )

  const targetKey = createMemo(() => {
    const loc = location()
    const prefix = loc.ref?.workspaceID ? `${loc.directory}\nws:${loc.ref.workspaceID}` : loc.directory
    const sessionID = params.id
    if (sessionID) return `${prefix}\nsession:${sessionID}`
    if (options?.draftID) return `${prefix}\ndraft:${options.draftID}`
    return `${prefix}\ndefault`
  })

  const connected = () => serverSDK.connection.status() === "connected"

  const rawCatalog = createMemo<readonly ExecutionSourceCatalogEntry[] | undefined>(() => {
    const loc = location()
    return data.location.executionSource?.list(loc)
  })

  const catalog = createMemo<readonly ExecutionSourceCatalogEntry[]>(() => rawCatalog() ?? [])
  const catalogLoaded = () => rawCatalog() !== undefined

  const preferences = createMemo<ExecutionSourcePreferences | undefined>(() => data.executionSource?.preferences.get())
  const showInComposer = () => preferences()?.showInComposer ?? true

  const savedSelection = createMemo(() => (storageReady() ? store.targets[targetKey()] : undefined))
  const currentSession = createMemo(() => (params.id ? data.session.get(params.id) : undefined))

  const needsProtectionCheck = createMemo(() => {
    const saved = savedSelection()
    if (saved && saved.source !== "builtin") return true
    const bound = currentSession()?.executionSource
    if (bound && bound.source !== "builtin") return true
    return showInComposer() && catalog().some(isExecutionSourceCandidateReady)
  })

  // Lightweight protection check backed by Session.Info (`requiresAdoptionConfirmation`).
  // Never calls `/api/session/:id/bindings` (which loads unbounded history). Only performs a lightweight
  // `GET /api/session/:id` sync when the cached Session read model lacks the boolean and external options are relevant.
  const runProtectionSync = async (id: string, force: boolean) => {
    const owner = serverSDK.api
    const attempt = ++protectionGeneration
    if (!connected()) {
      setProtectionSync({ status: "idle" })
      return
    }
    setProtectionSync({ sessionID: id, owner, status: "checking" })
    try {
      if (force) data.session.invalidate(id)
      await data.session.sync(id)
      if (disposed || attempt !== protectionGeneration || serverSDK.api !== owner || params.id !== id) return
      const refreshed = data.session.get(id)
      if (
        refreshed &&
        (refreshed.controller?.kind === "child" ||
          refreshed.mode === "custom" ||
          typeof refreshed.requiresAdoptionConfirmation === "boolean")
      ) {
        setProtectionSync({ sessionID: id, owner, status: "idle" })
        return
      }
      setProtectionSync({ sessionID: id, owner, status: "error" })
    } catch {
      if (disposed || attempt !== protectionGeneration || serverSDK.api !== owner || params.id !== id) return
      setProtectionSync({ sessionID: id, owner, status: "error" })
    }
  }

  createEffect(() => {
    const id = params.id
    const owner = serverSDK.api
    if (!id) {
      protectionGeneration += 1
      setProtectionSync({ status: "idle" })
      return
    }
    const session = currentSession()
    if (
      session &&
      (session.controller?.kind === "child" ||
        session.mode === "custom" ||
        typeof session.requiresAdoptionConfirmation === "boolean")
    ) {
      protectionGeneration += 1
      setProtectionSync({ sessionID: id, owner, status: "idle" })
      return
    }
    if (!needsProtectionCheck()) return
    if (!connected()) {
      // Do not mark a request as in-flight while offline; keep status idle so reconnecting on
      // the same client instance immediately triggers the lightweight protection check.
      protectionGeneration += 1
      setProtectionSync({ status: "idle" })
      return
    }
    const previous = untrack(protectionSync)
    if (previous.sessionID === id && previous.owner === owner && previous.status !== "idle") return
    void runProtectionSync(id, Boolean(session))
  })

  const protectionStatus = createMemo<ExecutionSourceProtectionStatus>(() => {
    const id = params.id
    if (!id) return "unprotected"
    const session = currentSession()
    if (session?.controller?.kind === "child" || session?.mode === "custom") return "protected"
    if (session?.requiresAdoptionConfirmation === true) return "protected"
    if (session?.requiresAdoptionConfirmation === false) return "unprotected"
    const syncState = protectionSync()
    if (syncState.sessionID === id && syncState.owner === serverSDK.api) {
      if (syncState.status === "error") return "error"
      if (syncState.status === "checking") return "checking"
    }
    return "checking"
  })

  const retryProtectionCheck = async () => {
    const id = params.id
    if (!id) return
    await runProtectionSync(id, true)
  }

  const isChildSession = createMemo(() => currentSession()?.controller?.kind === "child")

  const canSwitch = createMemo(() => protectionStatus() === "unprotected")

  const canReturnToOmnixa = createMemo(() => !isChildSession())

  createEffect(() => {
    const loc = location()
    const owner = serverSDK.api
    if (!connected() || !loc.directory) return

    const attempt = ++generation
    const resource = data.location.executionSource
    const prefs = data.executionSource?.preferences
    if (!resource) return
    setSyncing(true)
    setCatalogError(undefined)
    void Promise.all([resource.sync(loc), prefs ? prefs.sync().catch(() => undefined) : Promise.resolve()])
      .catch((error) => {
        if (disposed || attempt !== generation || serverSDK.api !== owner || location().directory !== loc.directory)
          return
        setCatalogError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (disposed || attempt !== generation || serverSDK.api !== owner || location().directory !== loc.directory)
          return
        setSyncing(false)
      })
  })

  const refresh = async () => {
    const loc = location()
    const owner = serverSDK.api
    if (!connected() || !loc.directory) return
    const attempt = ++generation
    setSyncing(true)
    setCatalogError(undefined)
    try {
      data.location.executionSource?.invalidate(loc)
      data.executionSource?.preferences.invalidate()
      const tasks: Array<Promise<unknown>> = [
        data.location.executionSource?.sync(loc) ?? Promise.resolve(),
        data.executionSource?.preferences.sync() ?? Promise.resolve(),
      ]
      if (params.id && protectionStatus() === "error") {
        tasks.push(retryProtectionCheck())
      }
      await Promise.all(tasks)
    } catch (error) {
      if (disposed || attempt !== generation || serverSDK.api !== owner || location().directory !== loc.directory)
        return
      setCatalogError(error instanceof Error ? error.message : String(error))
    } finally {
      if (disposed || attempt !== generation || serverSDK.api !== owner || location().directory !== loc.directory)
        return
      setSyncing(false)
    }
  }

  const selection = createMemo<ExecutionSourceSelection | undefined>(() => {
    if (!storageReady()) return undefined
    const sessionID = params.id
    const saved = savedSelection()
    // Only discard local unconfirmed overrides when protection is confirmed by the server.
    // While verification is pending or failed, keep the user's choice intact instead of silently
    // falling back to the session default or Omnixa.
    if (sessionID && protectionStatus() === "protected") {
      if (saved?.source === "builtin" && canReturnToOmnixa()) return saved
      return currentSession()?.executionSource
    }
    if (saved) return saved
    if (!sessionID) return undefined
    return currentSession()?.executionSource
  })

  const sendBlockReason = createMemo<ExecutionSourceSendBlockReason | undefined>(() => {
    const sessionID = params.id
    if (!sessionID) return undefined
    const status = protectionStatus()
    if (status !== "checking" && status !== "error") return undefined
    const current = selection()
    if (!current || current.source === "builtin") return undefined
    const bound = currentSession()?.executionSource
    if (sameExecutionSource(current, bound)) return undefined
    return status
  })

  const entry = createMemo<ExecutionSourceCatalogEntry | undefined>(() =>
    findCatalogEntryForSelection(catalog(), selection()),
  )

  const unavailableReason = createMemo(() =>
    describeExecutionSourceUnavailable(selection(), entry(), {
      catalogLoaded: catalogLoaded(),
      connected: connected(),
    }),
  )

  const supportedEfforts = createMemo(() => executionSourceSupportedEfforts(selection(), entry()))
  const effort = createMemo(() => executionSourceEffortOf(selection()))
  const unsupportedEffort = createMemo(() => executionSourceUnsupportedEffort(selection(), entry()))

  const select = (next: ExecutionSourceSelection | undefined, selectOpts?: { readonly inheritEffort?: boolean }) => {
    if (!storageReady()) return
    const key = targetKey()
    if (!next || next.source === "builtin") {
      if (!canReturnToOmnixa()) return
      setStore("targets", key, {
        source: "builtin",
        contributionID: undefined,
        connection: undefined,
        model: undefined,
        modelProvider: undefined,
        options: undefined,
      })
      return
    }
    if (!canSwitch()) return
    const previous = selection()
    const matched = findCatalogEntryForSelection(catalog(), next)
    const resolvedConnection = matched
      ? resolveActiveExecutionSourceConnection(matched, next.connection, next.connection ? undefined : previous)
      : { ok: true as const, connection: next.connection }
    if (!resolvedConnection.ok) return
    const defaultConnection = resolvedConnection.connection
    const targetModel = findSelectedModelDescriptor({ ...next, connection: defaultConnection }, matched)
    const defaultModel = matched?.snapshots
      ? next.model === "default"
        ? undefined
        : next.model
      : (next.model ?? targetModel?.id)
    const defaultProvider = defaultModel ? (next.modelProvider ?? targetModel?.modelProvider) : undefined

    const sameSourceAndConnection =
      previous !== undefined &&
      previous.source === next.source &&
      previous.contributionID === (next.contributionID ?? matched?.contributionID) &&
      sameExecutionSourceConnection(previous.connection, defaultConnection)

    const shouldInheritEffort = selectOpts?.inheritEffort === true && !("options" in next)
    const nextOptions = normalizeExecutionSourceOptions(
      shouldInheritEffort && sameSourceAndConnection
        ? (() => {
            const prevEffort = executionSourceEffortOf(previous)
            if (!prevEffort) return previous.options
            if (targetModel?.supportedEfforts?.includes(prevEffort)) return previous.options
            const rest = { ...previous.options }
            delete rest.effort
            return rest
          })()
        : next.options,
    )

    // Any change drops stale adoption confirmation; adoption tokens cover options as well.
    setStore("targets", key, {
      source: next.source,
      contributionID: next.contributionID ?? matched?.contributionID,
      connection: defaultConnection,
      model: defaultModel,
      modelProvider: defaultProvider,
      options: nextOptions,
    })
  }

  const setModel = (model: string | undefined, modelProvider?: string) => {
    if (!canSwitch()) return
    const current = selection()
    if (!current || current.source === "builtin") return
    const matched = entry()
    const prevEffort = executionSourceEffortOf(current)
    const targetModel = findSelectedModelDescriptor({ ...current, model, modelProvider }, matched)
    const nextOptions: Record<string, ExecutionSourceOptionValue> | undefined = (() => {
      if (!current.options) return undefined
      if (!prevEffort || targetModel?.supportedEfforts?.includes(prevEffort)) return current.options
      const rest = { ...current.options }
      delete rest.effort
      return normalizeExecutionSourceOptions(rest)
    })()
    select(
      {
        ...current,
        model,
        modelProvider,
        options: nextOptions,
      },
      { inheritEffort: false },
    )
  }

  const setConnection = (connection: ExecutionSourceConnection | undefined) => {
    if (!canSwitch()) return
    const current = selection()
    if (!current || current.source === "builtin") return
    const rest = current.options ? { ...current.options } : undefined
    if (rest) delete rest.effort
    select(
      {
        ...current,
        connection,
        ...(entry()?.snapshots ? { model: undefined, modelProvider: undefined } : {}),
        options: normalizeExecutionSourceOptions(rest),
      },
      { inheritEffort: false },
    )
  }

  const setEffort = (nextEffort: string | undefined) => {
    if (!canSwitch()) return
    const current = selection()
    if (!current || current.source === "builtin") return
    const base: Record<string, ExecutionSourceOptionValue> = { ...(current.options ?? {}) }
    if (nextEffort) base.effort = nextEffort
    if (!nextEffort) delete base.effort
    select(
      {
        ...current,
        options: normalizeExecutionSourceOptions(base),
      },
      { inheritEffort: false },
    )
  }

  return {
    catalog,
    preferences,
    showInComposer,
    canSwitch,
    canReturnToOmnixa,
    protectionStatus,
    sendBlockReason,
    retryProtectionCheck,
    catalogLoaded,
    connected,
    catalogError,
    refresh,
    selection,
    entry,
    unavailableReason,
    supportedEfforts,
    effort,
    unsupportedEffort,
    ready: storageReady,
    loading: () => !storageReady() || (syncing() && catalog().length === 0),
    select,
    setModel,
    setConnection,
    setEffort,
  }
}
