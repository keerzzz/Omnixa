import type {
  ExecutionSourceCatalogEntry,
  ExecutionSourceConnection,
  ExecutionSourceSelection,
} from "@omnixa/client/promise"
import { Schema } from "effect"
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { Persistence } from "@/runtime/persistence/schema"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { useSessionParams } from "@/session/content-context"
import { useWorkspaceLocation } from "@/workspaces/location"
import {
  describeExecutionSourceUnavailable,
  sameExecutionSource,
  type ExecutionSourceControl,
} from "./execution-source-helpers"

export { describeExecutionSourceUnavailable, sameExecutionSource, type ExecutionSourceControl }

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

const StoredSelectionSchema = Schema.Struct({
  source: Schema.String,
  contributionID: Persistence.optional(Schema.String),
  connection: Persistence.optional(Schema.Union([NativeConnectionSchema, ManagedConnectionSchema])),
  model: Persistence.optional(Schema.String),
  modelProvider: Persistence.optional(Schema.String),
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
  let disposed = false
  let generation = 0

  onCleanup(() => {
    disposed = true
    generation += 1
  })

  const [store, setStore, _, storageReady] = persisted(
    Persist.serverGlobal(serverSDK.scope, "execution-source.selection.v1"),
    ExecutionSourceStoreSchema,
    { targets: {} },
  )

  const targetKey = createMemo(() => {
    const directory = location().directory
    const sessionID = params.id
    if (sessionID) return `${directory}\nsession:${sessionID}`
    if (options?.draftID) return `${directory}\ndraft:${options.draftID}`
    return `${directory}\ndefault`
  })

  createEffect(() => {
    const directory = location().directory
    const owner = serverSDK.api
    const connected = serverSDK.connection.status() === "connected"
    if (!connected || !directory) return

    const attempt = ++generation
    const resource = data.location.executionSource
    if (!resource) return
    setSyncing(true)
    void resource
      .sync({ directory })
      .catch(() => undefined)
      .finally(() => {
        if (disposed || attempt !== generation || serverSDK.api !== owner || location().directory !== directory) return
        setSyncing(false)
      })
  })

  const catalog = createMemo<readonly ExecutionSourceCatalogEntry[]>(() => {
    const directory = location().directory
    return data.location.executionSource?.list({ directory }) ?? []
  })

  const selection = createMemo<ExecutionSourceSelection | undefined>(() => {
    if (!storageReady()) return undefined
    const saved = store.targets[targetKey()]
    if (saved) return saved
    const sessionID = params.id
    if (!sessionID) return undefined
    return data.session.get(sessionID)?.executionSource
  })

  const entry = createMemo<ExecutionSourceCatalogEntry | undefined>(() => {
    const current = selection()
    const sourceID = current?.source ?? "builtin"
    const items = catalog()
    if (current?.contributionID) {
      const exact = items.find((item) => item.contributionID === current.contributionID && item.id === sourceID)
      if (exact) return exact
    }
    return items.find((item) => item.id === sourceID)
  })

  const unavailableReason = createMemo(() => describeExecutionSourceUnavailable(selection(), entry()))

  const select = (next: ExecutionSourceSelection | undefined) => {
    if (!storageReady()) return
    const key = targetKey()
    if (!next || next.source === "builtin") {
      setStore("targets", key, {
        source: "builtin",
        contributionID: undefined,
        connection: undefined,
        model: undefined,
        modelProvider: undefined,
      })
      return
    }
    const matched = catalog().find((item) =>
      next.contributionID ? item.contributionID === next.contributionID : item.id === next.source,
    )
    const defaultModel = next.model ?? matched?.models.find((item) => item.isDefault)?.id ?? matched?.models[0]?.id
    const defaultProvider =
      next.modelProvider ?? matched?.models.find((item) => item.id === defaultModel)?.modelProvider
    const defaultConnection = next.connection ?? matched?.instances.find((item) => item.available)?.connection
    setStore("targets", key, {
      source: next.source,
      contributionID: next.contributionID ?? matched?.contributionID,
      connection: defaultConnection,
      model: defaultModel,
      modelProvider: defaultProvider,
    })
  }

  const setModel = (model: string | undefined, modelProvider?: string) => {
    const current = selection()
    if (!current || current.source === "builtin") return
    select({
      ...current,
      model,
      modelProvider,
    })
  }

  const setConnection = (connection: ExecutionSourceConnection | undefined) => {
    const current = selection()
    if (!current || current.source === "builtin") return
    select({
      ...current,
      connection,
    })
  }

  return {
    catalog,
    selection,
    entry,
    unavailableReason,
    ready: storageReady,
    loading: () => !storageReady() || (syncing() && catalog().length === 0),
    select,
    setModel,
    setConnection,
  }
}
