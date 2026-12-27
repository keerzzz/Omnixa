import { DelegatedModelSetting } from "./delegated-model"
import { AccountDialog } from "./account-dialog"
import { connectionOptions, connectionRef, connectionRefKey } from "@/providers/models/key"
import { SessionProviderConnection } from "./session-binding"
import { Button } from "@omnixa/ui/button"
import { Badge } from "@omnixa/ui/badge"
import { useDialog } from "@omnixa/ui/context/dialog"
import { Icon } from "@omnixa/ui/icon"
import { Menu } from "@omnixa/ui/menu"
import { Select } from "@omnixa/ui/select"
import { Switch } from "@omnixa/ui/switch"
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "@omnixa/ui/dialog"
import type {
  ModelSourceConnectionRef,
  ProviderDefinitionInfo,
  ProviderDefinitionSaveInput,
} from "@omnixa/client/promise"
import { showToast } from "@/shell/notifications/toast"
import { useProviders } from "@/providers/catalog/providers"
import { partitionProvidersByCategory, providerCategory, type ProviderCategory } from "@/providers/catalog/order"
import { useIntegrations } from "@/providers/catalog/integrations"
import { createEffect, createMemo, type Component, For, onCleanup, Show, untrack } from "solid-js"
import { createStore, unwrap } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { DialogConnectProvider, useProviderConnectController } from "@/providers/connect/dialog"
import { CustomProviderForm } from "@/providers/credentials/dialog"
import { ProviderModelIcon } from "@/providers/models/provider-group"
import { SettingsList } from "@/settings/list"
import { activeProviderAccount, providerAccounts, type ProviderAccount } from "./accounts"
import "@/settings/settings.css"

type ProviderSource = "env" | "api" | "account" | "config" | "custom"

type ProviderItem = ReturnType<ReturnType<typeof useProviders>["connected"]>[number]

type ProviderCatalogTab = "featured" | ProviderCategory | "all"

type ProviderSettingsState = {
  connecting: boolean
  credentialID?: string
  definitionLoading: boolean
  definitionError?: string
  definitionAction?: string
  discoveryExpanded?: string
  discoveryConnection?: ModelSourceConnectionRef
  discoveryBusy: boolean
  discoveryError?: string
  catalogCategory: ProviderCatalogTab
}

type DiscoveryRequestState = {
  generation: number
  controller: AbortController | undefined
}

const PROVIDER_NOTES = [
  { match: (id: string) => id === "anthropic", key: "dialog.provider.anthropic.note" },
  { match: (id: string) => id.startsWith("github-copilot"), key: "dialog.provider.copilot.note" },
  { match: (id: string) => id === "openai", key: "dialog.provider.openai.note" },
  { match: (id: string) => id === "google", key: "dialog.provider.google.note" },
  { match: (id: string) => id === "openrouter", key: "dialog.provider.openrouter.note" },
  { match: (id: string) => id === "vercel", key: "dialog.provider.vercel.note" },
] as const

export const SettingsProviders: Component<{
  directory: string | undefined
}> = (props) => {
  const dialog = useDialog()
  const language = useLanguage()
  const serverSdk = useServerSDK()
  const data = useData()
  const providers = useProviders(() => props.directory)
  const integrations = useIntegrations(() => props.directory)
  const providerConnect = useProviderConnectController()
  const definition = data.location.provider.definition
  const discovery = data.location.provider.discovery
  const location = () => (props.directory ? { directory: props.directory } : undefined)
  const lifetime = { active: true, generation: 0 }

  const discoveryRequest: DiscoveryRequestState = {
    generation: 0,
    controller: undefined,
  }

  const [state, setState] = createStore<ProviderSettingsState>({
    connecting: false,
    credentialID: undefined,
    definitionLoading: false,
    definitionError: undefined,
    definitionAction: undefined,
    discoveryBusy: false,
    catalogCategory: "featured",
  })

  onCleanup(() => {
    lifetime.active = false
    cancelDiscovery()
  })
  createEffect(() => {
    const client = serverSdk.api
    const ref = location()

    if (serverSdk.connection.status() !== "connected") return
    untrack(() => void loadDefinitions(client, ref))
  })

  async function loadDefinitions(client = serverSdk.api, ref = location()) {
    const generation = ++lifetime.generation
    setState({ definitionLoading: true, definitionError: undefined })

    try {
      await definition.sync(ref)
    } catch (error) {
      if (!lifetime.active || client !== serverSdk.api || generation !== lifetime.generation) return
      setState("definitionError", error instanceof Error ? error.message : String(error))
    } finally {
      if (lifetime.active && client === serverSdk.api && generation === lifetime.generation)
        setState("definitionLoading", false)
    }
  }

  const savedDefinitions = createMemo(() => [
    ...new Map((definition.list(location())?.definitions ?? []).map((item) => [item.providerID, item])).values(),
  ])
  const definitionKey = (item: ProviderDefinitionInfo) =>
    item.providerID + "\n" + (item.target?.path ?? item.source.path ?? item.source.scope)

  createEffect(() => {
    const client = serverSdk.api
    const ref = location()
    const status = serverSdk.connection.status()
    const key = state.discoveryExpanded
    const connection = state.discoveryConnection
    untrack(() => {
      cancelDiscovery()

      if (status !== "connected" || !key) return
      const item = savedDefinitions().find((item) => definitionKey(item) === key)

      if (!item) return
      const generation = discoveryRequest.generation
      // oxlint-disable-next-line anti-slop/no-unknown-parameters -- SAFETY: Promise rejection values are opaque; the handler guards Error before producing display text.
      void discovery.sync(item.providerID, connection, ref).catch((error: unknown) => {
        if (!lifetime.active || client !== serverSdk.api || generation !== discoveryRequest.generation) return
        setState("discoveryError", error instanceof Error ? error.message : String(error))
      })
    })
  })

  const definitionStatus = (item: ProviderDefinitionInfo) => {
    const adoption = item.definition.adoption

    if (adoption && adoption.phase !== "ready")
      return language.t(
        adoption.phase === "draft" ? "settings.providers.definitions.draft" : "settings.providers.definitions.applying",
      )

    return language.t(
      item.definition.disabled ? "settings.providers.definitions.disabled" : "settings.providers.definitions.enabled",
    )
  }

  const editDefinition = (
    item: ProviderDefinitionInfo,
    addConnection = false,
    connection?: ModelSourceConnectionRef,
  ) => {
    void dialog.show(
      () => (
        <Dialog size="large" preventBackdropDismiss>
          <DialogHeader>
            <DialogTitle>{language.t("provider.custom.title")}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <CustomProviderForm
              directory={props.directory}
              defaultLocation={props.directory === undefined}
              providerID={item.providerID}
              targetPath={item.target?.path}
              connection={connection}
              addConnection={addConnection}
              onSaved={() => {
                definition.invalidate(location())
                void loadDefinitions()
              }}
            />
          </DialogBody>
        </Dialog>
      ),
      () => {
        definition.invalidate(location())
        void loadDefinitions()
      },
    )
  }

  async function changeDefinition(
    item: ProviderDefinitionInfo,
    action:
      | "toggle"
      | "remove"
      | {
          connection?: ModelSourceConnectionRef
          set: NonNullable<ProviderDefinitionSaveInput["connectionPatch"]>["set"]
        },
  ) {
    const target = item.target

    if (!target?.writable || state.definitionAction) throw new Error(language.t("common.requestFailed"))
    const client = serverSdk.api
    const ref = location()
    const generation = lifetime.generation
    setState({ definitionAction: definitionKey(item), definitionError: undefined })

    try {
      if (action === "remove") {
        const response = await client.provider.definition.remove({
          providerID: item.providerID,
          target: { scope: target.scope, path: target.path },
          expectedDigest: target.digest,
          location: ref,
        })

        if (!lifetime.active || client !== serverSdk.api || generation !== lifetime.generation) return

        if (response.data.definition.status === "conflict" || response.data.definition.status === "failed")
          throw new Error(response.data.definition.message ?? language.t("provider.custom.status.failed"))
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("settings.providers.definitions.removed"),
          description: response.data.inherited.length
            ? language.t("settings.providers.definitions.inherited", {
                sources: response.data.inherited.map((source) => source.path ?? source.scope).join(", "),
              })
            : undefined,
        })
      }

      if (action !== "remove") {
        const response = await client.provider.definition.save({
          providerID: item.providerID,
          target: { scope: target.scope, path: target.path },
          expectedDigest: target.digest,
          submissionID: crypto.randomUUID(),
          ...(action === "toggle"
            ? { patch: { set: { disabled: !item.definition.disabled } } }
            : action.connection
              ? { patch: {}, connection: action.connection, connectionPatch: { set: action.set } }
              : { patch: { set: { discovery: action.set?.discovery } } }),
          credential: { type: "keep" },
          location: ref,
        })

        if (!lifetime.active || client !== serverSdk.api || generation !== lifetime.generation) return

        if (
          response.data.definition.status === "conflict" ||
          response.data.definition.status === "failed" ||
          response.data.catalog.status === "failed" ||
          response.data.catalog.status === "pending"
        )
          throw new Error(
            response.data.definition.message ??
              response.data.catalog.message ??
              language.t("provider.custom.status.failed"),
          )
      }

      definition.invalidate(ref)
      data.location.provider.invalidate(ref)
      data.location.model.invalidate(ref)
      const connection = typeof action === "string" ? undefined : action.connection
      discovery.invalidate(item.providerID, connection, ref)
      data.location.model.catalog.invalidate(item.providerID, connection, ref)
      await Promise.all([
        definition.sync(ref),
        data.location.provider.sync(ref),
        data.location.model.sync(ref),
        state.discoveryExpanded === definitionKey(item) &&
          action !== "remove" &&
          discovery.sync(item.providerID, state.discoveryConnection, ref),
      ])
    } finally {
      if (lifetime.active) setState("definitionAction", undefined)
    }
  }

  function definitionError(error: unknown) {
    if (lifetime.active) setState("definitionError", error instanceof Error ? error.message : String(error))
  }

  function confirmLayer(item: ProviderDefinitionInfo) {
    const snapshot = structuredClone(unwrap(item))
    const api = serverSdk.api
    const directory = props.directory
    void dialog.show(() => (
      <Dialog size="normal" preventBackdropDismiss>
        <DialogHeader>
          <DialogTitle>{language.t("settings.providers.definitions.remove")}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div class="flex flex-col gap-4 px-5 pb-5 text-13-regular text-text-base">
            <p>
              {language.t("settings.providers.account.layer", {
                provider: snapshot.definition.name ?? snapshot.providerID,
              })}
            </p>
            <p class="break-all">{snapshot.target?.path}</p>
            <div class="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => dialog.close()}>
                {language.t("common.cancel")}
              </Button>
              <Button
                disabled={api !== serverSdk.api || props.directory !== directory}
                onClick={() => {
                  if (!lifetime.active || serverSdk.api !== api || props.directory !== directory) return
                  dialog.close()
                  void changeDefinition(snapshot, "remove").catch(definitionError)
                }}
              >
                {language.t("common.delete")}
              </Button>
            </div>
          </div>
        </DialogBody>
      </Dialog>
    ))
  }

  function cancelDiscovery() {
    discoveryRequest.generation++
    discoveryRequest.controller?.abort()
    discoveryRequest.controller = undefined
    setState({ discoveryBusy: false, discoveryError: undefined })
  }

  function expandDiscovery(item: ProviderDefinitionInfo) {
    const key = definitionKey(item)
    setState({ discoveryExpanded: state.discoveryExpanded === key ? undefined : key, discoveryConnection: undefined })
  }

  async function refreshDiscovery(item: ProviderDefinitionInfo) {
    if (state.discoveryBusy || state.definitionAction) return
    cancelDiscovery()
    const client = serverSdk.api
    const ref = location()
    const connection = state.discoveryConnection
    const generation = discoveryRequest.generation
    const controller = new AbortController()
    discoveryRequest.controller = controller
    const fresh = () =>
      lifetime.active &&
      client === serverSdk.api &&
      generation === discoveryRequest.generation &&
      !controller.signal.aborted
    setState("discoveryBusy", true)

    try {
      await client.provider.discovery.refresh(
        { providerID: item.providerID, connection, force: true, location: ref },
        { signal: controller.signal },
      )

      if (!fresh()) return
      discovery.invalidate(item.providerID, connection, ref)
      await discovery.sync(item.providerID, connection, ref)
    } catch (error) {
      if (fresh()) setState("discoveryError", error instanceof Error ? error.message : String(error))
    } finally {
      if (fresh()) {
        setState("discoveryBusy", false)
        discoveryRequest.controller = undefined
      }
    }
  }

  function DiscoveryControls(control: { item: ProviderDefinitionInfo }) {
    const list = () => discovery.get(control.item.providerID, state.discoveryConnection, location())

    const options = () => [
      { key: "active", label: language.t("provider.discovery.activeConnection"), connection: undefined },
      ...connectionOptions(control.item.connections),
    ]
    const key = () => (state.discoveryConnection ? connectionRefKey(state.discoveryConnection) : "active")
    const selected = () =>
      state.discoveryConnection ?? (control.item.activeConnection && connectionRef(control.item.activeConnection))
    const settings = () => {
      const connection = selected()
      return connection && control.item.definition.connections?.[connectionRefKey(connection)]?.discovery
    }
    const enabled = () => settings()?.enabled ?? control.item.definition.discovery?.enabled ?? true
    const save = (value: { enabled?: boolean; autoSync?: boolean }) =>
      void changeDefinition(control.item, { connection: selected(), set: { discovery: value } }).catch(definitionError)

    return (
      <section
        class="flex basis-full min-w-0 flex-col gap-3 border-t border-border-weak pt-3"
        aria-label={language.t("provider.discovery.title")}
      >
        <Select
          options={options()}
          current={options().find((item) => item.key === key())}
          value={(item) => item.key}
          label={(item) => item.label}
          disabled={state.discoveryBusy}
          aria-label={language.t("provider.discovery.connection")}
          onSelect={(option) => {
            if (!option) return
            setState("discoveryConnection", option.connection)
          }}
        />
        <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Switch
            checked={enabled()}
            onChange={(value) => save({ enabled: value })}
            disabled={!control.item.target?.writable || state.definitionAction !== undefined || state.discoveryBusy}
          >
            {language.t("provider.discovery.source")}
          </Switch>
          <Switch
            checked={settings()?.autoSync ?? control.item.definition.discovery?.autoSync ?? false}
            onChange={(value) => save({ autoSync: value })}
            disabled={!control.item.target?.writable || state.definitionAction !== undefined || state.discoveryBusy}
          >
            {language.t("provider.discovery.autoSync")}
          </Switch>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button
            size="small"
            variant="neutral"
            onClick={() => void refreshDiscovery(control.item)}
            disabled={state.discoveryBusy || state.definitionAction !== undefined || !enabled()}
          >
            {language.t("provider.discovery.refresh")}
          </Button>
          <Show when={state.discoveryBusy}>
            <Button size="small" variant="ghost" onClick={cancelDiscovery}>
              {language.t("provider.discovery.cancel")}
            </Button>
          </Show>
          <Button
            size="small"
            variant="ghost"
            onClick={() => editDefinition(control.item, false, selected())}
            disabled={!control.item.target?.writable || state.definitionAction !== undefined}
          >
            {language.t("provider.discovery.manage", {
              provider: control.item.definition.name ?? control.item.providerID,
            })}
          </Button>
        </div>
        <p role="status" class="text-12-regular text-text-weak">
          {language.t(
            "provider.discovery.phase." + (state.discoveryBusy ? "fetching" : (list()?.status.phase ?? "idle")),
          )}
          <Show when={!state.discoveryBusy && list()?.status.latencyMs !== undefined}>
            <span> · {language.t("provider.discovery.latency", { ms: list()!.status.latencyMs! })}</span>
          </Show>
        </p>
        <Show when={state.discoveryError}>
          <p role="alert" class="text-13-regular text-text-base">
            {state.discoveryError}
          </p>
        </Show>
        <Show when={list()}>
          {(read) => (
            <>
              <Show when={read().status.error}>
                {(error) => (
                  <div role="alert" class="flex flex-col gap-1 text-13-regular text-text-base">
                    <p>
                      {error().httpStatus !== undefined &&
                      error().httpStatus !== 404 &&
                      !error().message.includes(String(error().httpStatus))
                        ? `${error().message} (${language.t("provider.discovery.httpStatus", { status: error().httpStatus! })})`
                        : error().message}
                    </p>
                    <Show when={error().httpStatus === 404}>
                      <p class="text-12-regular text-text-weak">{language.t("provider.discovery.http404")}</p>
                    </Show>
                  </div>
                )}
              </Show>
              <Show when={read().status.identity}>
                {(identity) => <p class="text-12-regular text-text-weak break-all">{identity().listURL}</p>}
              </Show>
              <Show when={read().status.lastSuccessAt}>
                {(time) => (
                  <p class="text-12-regular text-text-weak">
                    {language.t("provider.discovery.lastSuccess", {
                      time: new Date(time()).toLocaleString(language.intl()),
                    })}
                  </p>
                )}
              </Show>
              <Show when={read().inventory && (read().status.phase === "failed" || read().status.phase === "partial")}>
                <p class="text-12-regular text-text-weak">
                  {language.t("provider.discovery.previousSuccess", {
                    time: new Date(read().inventory!.observedAt).toLocaleString(language.intl()),
                  })}
                </p>
              </Show>
              <Show when={read().inventory && !read().status.cachePersisted}>
                <p class="text-12-regular text-text-weak">{language.t("provider.discovery.cacheNotSaved")}</p>
              </Show>
              <For each={read().managed}>
                {(model) => (
                  <div class="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-12-regular">
                    <div class="min-w-0 flex-1">
                      <p class="text-text-base break-all">{model.metadata.name ?? model.ref.id}</p>
                      <p class="text-text-weak break-all">
                        {model.ref.id} · {model.modelID}
                      </p>
                      <Show when={model.origins.name}>
                        <p class="text-text-weak">{language.t("provider.model.origin." + model.origins.name)}</p>
                      </Show>
                    </div>
                    <span class="text-text-weak">
                      {language.t("provider.discovery.membership." + model.membership)}
                    </span>
                  </div>
                )}
              </For>
            </>
          )}
        </Show>
      </section>
    )
  }

  const integration = (item: ProviderItem) => {
    const id = item.integrationID ?? item.id

    return integrations.list().find((entry) => entry.id === id)
  }

  const connect = (provider?: string) => {
    let refreshed = false
    setState("connecting", true)
    providerConnect.select(provider)
    void dialog.show(
      () => (
        <DialogConnectProvider
          directory={props.directory}
          defaultLocation={props.directory === undefined}
          controller={providerConnect}
          onConnected={(providerID) => {
            // The custom form also reports saved definitions when its catalog refresh fails.
            refreshed = providerConnect.selected() === providerID
          }}
        />
      ),
      () => {
        const ref = location()
        setState("connecting", false)
        definition.invalidate(ref)
        void loadDefinitions(serverSdk.api, ref)
        if (refreshed) return
        data.location.integration.invalidate(ref)
        data.location.provider.invalidate(ref)
        data.location.model.invalidate(ref)
        void Promise.all([
          data.location.integration.sync(ref),
          data.location.provider.sync(ref),
          data.location.model.sync(ref),
        ]).catch(() => undefined)
      },
    )
  }

  const connected = createMemo(() => providers.connected())

  const definitionProvider = (item: ProviderDefinitionInfo): ProviderItem =>
    connected().find((provider) => provider.id === item.providerID) ?? {
      id: item.providerID,
      name: item.definition.name ?? item.providerID,
      models: {},
      source: "custom",
      env: [],
      options: {},
    }

  const preset = (item: ProviderDefinitionInfo) =>
    !item.definition.package &&
    !item.definition.settings?.baseURL &&
    !item.definition.models &&
    integration(definitionProvider(item))?.methods.some((method) => method.type === "key")

  const customDefinition = (item: ProviderItem) =>
    savedDefinitions().find((definition) => definition.providerID === item.id && !preset(definition))

  const addAccount = (item: ProviderItem) => {
    const saved = customDefinition(item)
    if (saved) return editDefinition(saved, true)
    connect(item.integrationID ?? item.id)
  }

  const definitionsReady = () => definition.list(location()) !== undefined

  const connectable = createMemo(() => {
    const connectedProviderIDs = new Set(connected().map((p) => p.id))
    const connectedIntegrationIDs = new Set(connected().map((p) => p.integrationID ?? p.id))
    const ready = definitionsReady()
    const suspendedDefinitionIDs = new Set(
      savedDefinitions()
        .filter(
          (item) =>
            Boolean(item.definition.disabled) ||
            Boolean(item.definition.adoption && item.definition.adoption.phase !== "ready"),
        )
        .map((item) => item.providerID),
    )

    const integrationList = integrations.list()
    const integrationIDs = new Set(integrationList.map((item) => item.id))
    const fromIntegrations = integrationList
      .filter(
        (item) =>
          !connectedIntegrationIDs.has(item.id) &&
          !suspendedDefinitionIDs.has(item.id) &&
          // Until provider definitions load, hold unclassified IDs so suspended custom drafts never flash as official cards.
          (ready || providerCategory(item.id) !== "other") &&
          !item.connections.some((connection) => connection.type === "credential"),
      )
      .map((item) => ({ id: item.id, name: item.name }))
    const fallbackPopular = providers
      .popular()
      .filter(
        (item) =>
          !integrationIDs.has(item.id) &&
          !connectedProviderIDs.has(item.id) &&
          !connectedIntegrationIDs.has(item.id) &&
          !suspendedDefinitionIDs.has(item.id),
      )
    return [...fromIntegrations, ...fallbackPopular]
  })

  const catalogPartition = createMemo(() => partitionProvidersByCategory(connectable()))

  const categoryLabel = (tab: ProviderCatalogTab) => {
    if (tab === "featured") return language.t("settings.providers.category.featured")
    if (tab === "all") return language.t("settings.providers.category.all")
    return language.t(`settings.providers.category.${tab}`)
  }

  const categoryCount = (tab: ProviderCatalogTab) => {
    const part = catalogPartition()
    if (tab === "featured") return part.featured.length
    if (tab === "all") return part.all.length
    return part.categories.find((group) => group.id === tab)?.items.length ?? 0
  }

  const categoryTabIDs = createMemo<readonly ProviderCatalogTab[]>(
    () => {
      const part = catalogPartition()
      const hasBeyondFeatured = part.all.length > part.featured.length
      const multipleWithoutFeatured = part.featured.length === 0 && part.categories.length > 1
      if (!hasBeyondFeatured && !multipleWithoutFeatured) return []
      const tabs: ProviderCatalogTab[] = []
      if (part.featured.length > 0) tabs.push("featured")
      part.categories.forEach((group) => {
        tabs.push(group.id)
      })
      tabs.push("all")
      return tabs
    },
    [],
    {
      equals: (prev, next) => prev.length === next.length && prev.every((id, index) => id === next[index]),
    },
  )

  createEffect(() => {
    if (!integrations.ready()) return
    const part = catalogPartition()
    // Keep "featured" as the default when no connectable providers exist yet so the first populated catalog lands on Featured 6 instead of All.
    if (part.all.length === 0) {
      if (state.catalogCategory !== "featured") setState("catalogCategory", "featured")
      return
    }
    const tabs = categoryTabIDs()
    if (tabs.length === 0) {
      const fallback: ProviderCatalogTab = part.featured.length > 0 ? "featured" : "all"
      if (state.catalogCategory !== fallback) setState("catalogCategory", fallback)
      return
    }
    if (!tabs.includes(state.catalogCategory)) setState("catalogCategory", tabs[0])
  })

  const activeCategory = createMemo<ProviderCatalogTab>(() => {
    const tabs = categoryTabIDs()
    if (tabs.length === 0) return catalogPartition().featured.length > 0 ? "featured" : "all"
    if (tabs.includes(state.catalogCategory)) return state.catalogCategory
    return tabs[0]
  })

  const visibleCatalog = createMemo(() => {
    const part = catalogPartition()
    const current = activeCategory()
    if (current === "featured") return part.featured
    if (current === "all") return part.all
    return part.categories.find((group) => group.id === current)?.items ?? []
  })

  let categoryTablist: HTMLDivElement | undefined

  const handleCategoryKeyDown = (event: KeyboardEvent, index: number) => {
    const tabs = categoryTabIDs()
    if (tabs.length <= 1) return
    const nextIndex =
      event.key === "ArrowRight"
        ? (index + 1) % tabs.length
        : event.key === "ArrowLeft"
          ? (index - 1 + tabs.length) % tabs.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? tabs.length - 1
              : -1
    if (nextIndex < 0) return
    event.preventDefault()
    const targetTab = tabs[nextIndex]
    setState("catalogCategory", targetTab)
    categoryTablist?.querySelector<HTMLButtonElement>(`[data-provider-category="${targetTab}"]`)?.focus()
  }

  // Connection state comes from the integration list like the TUI: credential
  // connections mean an API key or OAuth grant, env connections mean detected
  // environment variables, and a connectionless integration is config-provided.
  const source = (item: ProviderItem): ProviderSource | undefined => {
    const current = integration(item)
    const credential = current?.connections.find((connection) => connection.type === "credential")

    if (credential) return credential.method === "oauth" ? "account" : "api"

    if (current?.connections.some((connection) => connection.type === "env")) return "env"

    if (current) return "config"

    if (!("source" in item)) return
    const value = item.source

    if (value === "env" || value === "api" || value === "config" || value === "custom") return value

    return
  }

  const type = (item: ProviderItem) => {
    const current = source(item)

    if (current === "env") return language.t("settings.providers.tag.environment")

    if (current === "api") return language.t("provider.connect.method.apiKey")

    if (current === "account") return language.t("settings.providers.tag.account")

    if (current === "config") return language.t("settings.providers.tag.config")

    if (current === "custom") return language.t("settings.providers.tag.custom")

    return language.t("settings.providers.tag.other")
  }

  const canManageAccounts = (item: ProviderItem) => providerAccounts(integration(item)).length > 0

  const note = (id: string) => PROVIDER_NOTES.find((item) => item.match(id))?.key

  const refreshAccounts = async () => {
    const location = props.directory ? { directory: props.directory } : undefined
    definition.invalidate(location)
    data.location.integration.invalidate(location)
    data.location.provider.invalidate(location)
    data.location.model.invalidate(location)
    await Promise.all([
      definition.sync(location),
      data.location.integration.sync(location),
      data.location.provider.sync(location),
      data.location.model.sync(location),
    ])
  }

  const accountError = (cause: unknown) => {
    const message = cause instanceof Error ? cause.message : String(cause)
    showToast({ title: language.t("common.requestFailed"), description: message })
  }

  const activate = async (provider: ProviderItem, providerName: string, account: ProviderAccount) => {
    if (activeProviderAccount(integration(provider))?.id === account.id) return
    setState("credentialID", account.id)
    await serverSdk.api.credential
      .activate({ credentialID: account.id })
      .then(refreshAccounts)
      .then(() =>
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("settings.providers.account.switched.title", { provider: providerName }),
          description: language.t("settings.providers.account.switched.description", { account: account.label }),
        }),
      )
      .catch(accountError)
      .finally(() => setState("credentialID", undefined))
  }

  function manage(provider: ProviderItem, selected: ProviderAccount) {
    const saved = savedDefinitions().find((item) => item.providerID === provider.id)
    const targets = definition.list(location())?.targets
    const target = targets?.find((item) => item.preferred && item.writable) ?? targets?.find((item) => item.writable)
    const item: ProviderDefinitionInfo = saved
      ? structuredClone(unwrap(saved))
      : {
          providerID: provider.id,
          source: { scope: "virtual" },
          target: target && structuredClone(unwrap(target)),
          definition: {},
          redactedPaths: [],
          inherited: [],
          connections: [],
        }
    const account = structuredClone(unwrap(selected))
    const connection = connectionRef(account)
    const active = activeProviderAccount(integration(provider))?.id === account.id
    const ref = location()
    const editable = saved && !preset(saved)
    void dialog.show(() => (
      <AccountDialog
        provider={provider.name}
        item={item}
        account={account}
        active={active}
        location={ref}
        refresh={refreshAccounts}
        edit={editable ? () => editDefinition(item, false, connection) : undefined}
        save={async (action) => {
          if (!lifetime.active || ref?.directory !== props.directory)
            throw new Error(language.t("settings.providers.binding.changed"))
          await changeDefinition(item, {
            connection,
            set:
              action === "detach"
                ? { disabled: true, modelsMode: "explicit", models: {}, discovery: { autoSync: false } }
                : { disabled: action === "disable" },
          })
        }}
      />
    ))
  }

  function AccountMenu(menuProps: { provider: ProviderItem; name?: string }) {
    const accounts = () => providerAccounts(integration(menuProps.provider))
    const active = () => activeProviderAccount(integration(menuProps.provider))
    const name = () => menuProps.name ?? menuProps.provider.name
    const custom = () => customDefinition(menuProps.provider) !== undefined
    const group = () =>
      language.t(custom() ? "settings.providers.connection.group" : "settings.providers.account.group")
    const disabled = (account: ProviderAccount) =>
      savedDefinitions().find((item) => item.providerID === menuProps.provider.id)?.definition.connections?.[
        connectionRefKey(account)
      ]?.disabled

    return (
      <Menu placement="bottom-end" gutter={6}>
        <Menu.Trigger
          as={Button}
          size="normal"
          variant="ghost-muted"
          class="settings-provider-account-trigger"
          aria-label={language.t(
            custom() ? "settings.providers.connection.manage" : "settings.providers.account.manage",
            { provider: name() },
          )}
        >
          <span>{active()?.label ?? group()}</span>
          <Icon name="chevron-down" size="small" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content class="settings-provider-account-menu" onEscapeKeyDown={(event) => event.stopPropagation()}>
            <Menu.Group>
              <Menu.GroupLabel>{group()}</Menu.GroupLabel>
              <Menu.RadioGroup
                class="settings-provider-account-list"
                value={active()?.id}
                onChange={(credentialID) => {
                  const account = accounts().find((item) => item.id === credentialID)

                  if (account) void activate(menuProps.provider, name(), account)
                }}
              >
                <For each={accounts()}>
                  {(account) => (
                    <Menu.RadioItem
                      value={account.id}
                      closeOnSelect
                      disabled={state.credentialID !== undefined || disabled(account)}
                    >
                      <span class="settings-provider-account-label">{account.label}</span>
                      <Show when={disabled(account)}>
                        <Badge>{language.t("settings.providers.account.disabled")}</Badge>
                      </Show>
                    </Menu.RadioItem>
                  )}
                </For>
              </Menu.RadioGroup>
            </Menu.Group>
            <Menu.Separator />
            <Menu.Item disabled={state.credentialID !== undefined} onSelect={() => addAccount(menuProps.provider)}>
              {language.t(custom() ? "provider.custom.credential.create" : "settings.providers.account.add")}
            </Menu.Item>
            <Menu.Sub placement="left-start">
              <Menu.SubTrigger disabled={state.credentialID !== undefined || accounts().length === 0}>
                {language.t("settings.providers.account.settings")}
              </Menu.SubTrigger>
              <Menu.SubContent class="settings-provider-account-submenu">
                <For each={accounts()}>
                  {(account) => (
                    <Menu.Item
                      badge={account.id === active()?.id ? language.t("settings.providers.account.active") : undefined}
                      onSelect={() => manage(menuProps.provider, account)}
                    >
                      <span class="settings-provider-account-label">{account.label}</span>
                    </Menu.Item>
                  )}
                </For>
              </Menu.SubContent>
            </Menu.Sub>
          </Menu.Content>
        </Menu.Portal>
      </Menu>
    )
  }

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.providers.title")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.providers.description")}</span>
          </div>
        </div>
      </div>

      <div class="settings-tab-body settings-tab-body--sectioned settings-providers">
        <Show when={definition.list(location())}>
          {(list) => <DelegatedModelSetting list={list()} location={location()} />}
        </Show>
        <div class="settings-section" data-component="connected-providers-section">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="settings-section-title">{language.t("settings.providers.section.saved")}</h3>
            <div class="flex flex-wrap gap-2">
              <Button
                size="small"
                variant="ghost"
                onClick={() => {
                  definition.invalidate(location())
                  void loadDefinitions()
                }}
                disabled={state.definitionLoading}
              >
                {language.t("settings.providers.definitions.refresh")}
              </Button>
              <Button size="small" variant="neutral" icon="plus" onClick={() => connect()}>
                {language.t("settings.providers.definitions.add")}
              </Button>
            </div>
          </div>
          <Show when={state.definitionError}>
            <p role="alert" class="text-13-regular text-text-base">
              {state.definitionError}
            </p>
          </Show>
          <SettingsList variant="catalog">
            <Show
              when={savedDefinitions().length > 0 || connected().length > 0}
              fallback={
                <div class="settings-provider-empty">
                  {language.t(
                    state.definitionLoading
                      ? "settings.providers.definitions.loading"
                      : "settings.providers.definitions.empty",
                  )}
                </div>
              }
            >
              <For each={savedDefinitions()}>
                {(item) => (
                  <div class="settings-provider-row">
                    <div class="flex w-full min-w-0 flex-col gap-3">
                      <div class="settings-provider-lead min-w-0">
                        <ProviderModelIcon
                          provider={{ id: item.providerID, name: item.definition.name ?? item.providerID }}
                          class="settings-provider-icon shrink-0"
                        />
                        <div class="settings-provider-copy min-w-0">
                          <div class="settings-provider-main">
                            <span class="settings-provider-name truncate">
                              {item.definition.name ?? item.providerID}
                            </span>
                            <Badge>{definitionStatus(item)}</Badge>
                            <SessionProviderConnection
                              providerID={item.providerID}
                              connections={integration(definitionProvider(item))?.connections ?? item.connections}
                            />
                          </div>
                          <p class="text-12-regular text-text-weak break-all">
                            {item.providerID} ·{" "}
                            {item.source.path ?? language.t("settings.providers.definitions.virtual")}
                          </p>
                          <Show when={item.definition.settings?.baseURL}>
                            {(url) => <p class="text-12-regular text-text-weak break-all">{String(url())}</p>}
                          </Show>
                          <p class="text-12-regular text-text-weak">
                            {language.plural("settings.providers.connections", item.connections.length, {
                              count: item.connections.length,
                            })}
                            {" · "}
                            {language.plural(
                              "settings.providers.models",
                              new Set([
                                ...Object.keys(item.definition.models ?? {}),
                                ...Object.values(item.definition.connections ?? {}).flatMap((connection) =>
                                  Object.keys(connection.models ?? {}),
                                ),
                              ]).size,
                            )}
                          </p>
                          <Show when={item.inherited.length}>
                            <p class="text-12-regular text-text-weak break-all">
                              {language.t("settings.providers.definitions.inherited", {
                                sources: item.inherited.map((source) => source.path ?? source.scope).join(", "),
                              })}
                            </p>
                          </Show>
                          <Show when={item.target?.message}>
                            {(message) => <p class="text-12-regular text-text-weak">{message()}</p>}
                          </Show>
                        </div>
                      </div>
                      <div class="flex flex-wrap gap-2">
                        <Show when={canManageAccounts(definitionProvider(item))}>
                          <AccountMenu provider={definitionProvider(item)} />
                        </Show>
                        <Button
                          size="small"
                          variant="neutral"
                          icon="plus"
                          onClick={() => addAccount(definitionProvider(item))}
                          disabled={!item.target?.writable || state.definitionAction !== undefined}
                        >
                          {language.t(
                            preset(item) ? "settings.providers.connection.add" : "provider.custom.credential.create",
                          )}
                        </Button>
                        <Button
                          size="small"
                          variant="ghost-muted"
                          onClick={() => expandDiscovery(item)}
                          aria-expanded={state.discoveryExpanded === definitionKey(item)}
                        >
                          {language.t("provider.discovery.title")}
                        </Button>
                        <Button
                          size="small"
                          variant="ghost-muted"
                          onClick={() => editDefinition(item)}
                          disabled={!item.target?.writable || state.definitionAction !== undefined}
                          aria-label={language.t("settings.providers.definitions.edit", {
                            provider: item.definition.name ?? item.providerID,
                          })}
                        >
                          {language.t("common.edit")}
                        </Button>
                        <Button
                          size="small"
                          variant="ghost-muted"
                          onClick={() => void changeDefinition(item, "toggle").catch(definitionError)}
                          disabled={
                            !item.target?.writable ||
                            state.definitionAction !== undefined ||
                            Boolean(item.definition.adoption && item.definition.adoption.phase !== "ready")
                          }
                        >
                          {language.t(
                            item.definition.disabled
                              ? "settings.providers.definitions.allow"
                              : "settings.providers.definitions.disable",
                          )}
                        </Button>
                        <Button
                          size="small"
                          variant="ghost-muted"
                          onClick={() => confirmLayer(item)}
                          disabled={!item.target?.writable || state.definitionAction !== undefined}
                        >
                          {language.t("settings.providers.definitions.remove")}
                        </Button>
                      </div>
                      <Show when={state.discoveryExpanded === definitionKey(item)}>
                        <DiscoveryControls item={item} />
                      </Show>
                    </div>
                  </div>
                )}
              </For>
            </Show>
            <For
              each={connected().filter(
                (provider) => !savedDefinitions().some((item) => item.providerID === provider.id),
              )}
            >
              {(item) => (
                <div class="settings-provider-row group">
                  <div class="settings-provider-lead">
                    <ProviderModelIcon provider={item} class="settings-provider-icon shrink-0" />

                    <div class="settings-provider-main">
                      <span class="settings-provider-name truncate">{item.name}</span>
                      <Badge>{type(item)}</Badge>
                      <SessionProviderConnection
                        providerID={item.id}
                        connections={integration(item)?.connections ?? []}
                      />
                    </div>
                  </div>
                  <Show
                    when={canManageAccounts(item)}
                    fallback={
                      <Show when={source(item) === "env"}>
                        <span class="settings-provider-env-hint">
                          {language.t("settings.providers.connected.environmentDescription")}
                        </span>
                      </Show>
                    }
                  >
                    <AccountMenu provider={item} />
                  </Show>
                </div>
              )}
            </For>
          </SettingsList>
        </div>

        <section class="settings-section" aria-labelledby="settings-providers-popular-heading">
          <h3 id="settings-providers-popular-heading" class="settings-section-title">
            {language.t("settings.providers.section.popular")}
          </h3>
          <Show when={categoryTabIDs().length > 1}>
            <div
              ref={categoryTablist}
              class="settings-providers-pills"
              role="tablist"
              aria-label={language.t("settings.providers.category.label")}
            >
              <For each={categoryTabIDs()}>
                {(tab, index) => {
                  const selected = () => activeCategory() === tab
                  let buttonEl: HTMLButtonElement | undefined
                  onCleanup(() => {
                    if (document.activeElement !== buttonEl) return
                    queueMicrotask(() => {
                      if (!lifetime.active) return
                      if (
                        document.activeElement !== document.body &&
                        !categoryTablist?.contains(document.activeElement)
                      )
                        return
                      categoryTablist
                        ?.querySelector<HTMLButtonElement>(`[data-provider-category="${activeCategory()}"]`)
                        ?.focus()
                    })
                  })
                  return (
                    <button
                      ref={buttonEl}
                      type="button"
                      role="tab"
                      id={`provider-category-tab-${tab}`}
                      data-provider-category={tab}
                      class="settings-providers-pill"
                      aria-selected={selected()}
                      aria-controls="provider-category-panel"
                      tabIndex={selected() ? 0 : -1}
                      onClick={() => setState("catalogCategory", tab)}
                      onKeyDown={(event) => handleCategoryKeyDown(event, index())}
                    >
                      <span>{categoryLabel(tab)}</span>
                      <span class="settings-providers-pill-count">{categoryCount(tab)}</span>
                    </button>
                  )
                }}
              </For>
            </div>
          </Show>
          <div
            id="provider-category-panel"
            class="settings-providers-grid"
            role={categoryTabIDs().length > 1 ? "tabpanel" : undefined}
            aria-labelledby={categoryTabIDs().length > 1 ? `provider-category-tab-${activeCategory()}` : undefined}
          >
            <For each={visibleCatalog()}>
              {(item) => (
                <div class="settings-provider-row">
                  <div class="settings-provider-lead">
                    <ProviderModelIcon provider={item} class="settings-provider-icon shrink-0" />

                    <div class="settings-provider-copy">
                      <div class="settings-provider-main">
                        <span class="settings-provider-name">{item.name}</span>
                      </div>
                      <Show when={note(item.id)}>
                        {(key) => <p class="settings-provider-description">{language.t(key())}</p>}
                      </Show>
                    </div>
                  </div>
                  <Button
                    size="normal"
                    variant="neutral"
                    icon="plus"
                    disabled={!definitionsReady()}
                    onClick={() => connect(item.id)}
                  >
                    {language.t("common.connect")}
                  </Button>
                </div>
              )}
            </For>
          </div>

          <button type="button" class="settings-providers-view-all" onClick={() => connect()}>
            {language.t("dialog.provider.viewAll")}
          </button>
        </section>
      </div>
    </>
  )
}
