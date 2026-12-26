import { DelegatedModelSetting } from "@/settings/providers/delegated-model"
import { useFilteredList } from "@omnixa/ui/hooks"
import { Button } from "@omnixa/ui/button"
import { useDialog } from "@omnixa/ui/context/dialog"
import { Switch } from "@omnixa/ui/switch"
import { Tooltip } from "@omnixa/ui/tooltip"
import { type Component, createEffect, createMemo, For, onCleanup, Show, untrack } from "solid-js"
import { createStore } from "solid-js/store"

import { Schema } from "effect"
import type { ModelSourceConnectionRef } from "@omnixa/client/promise"
import { Persistence } from "@/runtime/persistence/schema"
import { useLanguage } from "@/runtime/i18n/language"
import { useModels } from "@/providers/models/models"
import { useIntegrations } from "@/providers/catalog/integrations"
import { connectionRefKey } from "@/providers/models/key"
import { connectionDefinition } from "@/providers/credentials/definition"
import { normalizeProviderList } from "@/runtime/server/global-sync/utils"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { ModelOverrideDialog } from "@/providers/credentials/model-override-dialog"
import { ModelTooltip } from "@/providers/models/tooltip"
import { sortProviderGroups } from "@/providers/catalog/order"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { ProviderModelSections } from "@/providers/models/provider-group"
import { SettingsSearchEmpty } from "@/settings/search-empty"
import { SettingsSearchField } from "@/settings/search-field"
import { SettingsModelGroups } from "./groups"

import "@/settings/settings.css"

type ModelItem = ReturnType<ReturnType<typeof useModels>["list"]>[number] & {
  connection?: ModelSourceConnectionRef
  connectionName?: string
}

export const ModelProvidersSchema = Schema.Struct({
  collapsed: Persistence.record(Persistence.fallback(Schema.Boolean, () => false)),
})

export const SettingsModels: Component<{
  active?: boolean
  onOpenRouting?: () => void
}> = (props) => {
  const language = useLanguage()
  const models = useModels()
  const integrations = useIntegrations(() => undefined)
  const serverSdk = useServerSDK()
  const data = useData()
  const dialog = useDialog()
  const definitions = data.location.provider.definition
  const [read, setRead] = createStore<{ error?: string }>({})
  const lifetime = { active: true }

  onCleanup(() => {
    lifetime.active = false
  })

  createEffect(() => {
    const api = serverSdk.api

    if (serverSdk.connection.status() !== "connected") return
    untrack(() => {
      setRead("error", undefined)
      // oxlint-disable-next-line anti-slop/no-unknown-parameters -- SAFETY: Promise rejection values are opaque; the handler guards Error before producing display text.
      void definitions.sync().catch((error: unknown) => {
        if (lifetime.active && api === serverSdk.api)
          setRead("error", error instanceof Error ? error.message : String(error))
      })
    })
  })

  const editable = (item: ModelItem) =>
    definitions
      .list()
      ?.definitions.find(
        (definition) =>
          definition.providerID === item.provider.id &&
          definition.target?.writable &&
          connectionDefinition(definition, item.connection ?? definition.activeConnection).definition.models?.[item.id],
      )

  const edit = (item: ModelItem) => {
    const definition = editable(item)

    if (!definition) return
    void dialog.show(() => (
      <ModelOverrideDialog
        mode="persisted"
        providerID={item.provider.id}
        modelID={item.id}
        modelName={item.name}
        targetPath={definition.target?.path}
        connection={item.connection ?? definition.activeConnection}
        runtimePackage={item.api.npm}
        defaultLocation
      />
    ))
  }

  const [store, setStore] = persisted(
    Persist.serverGlobal(serverSdk.scope, "settings-v2.models.providers"),
    ModelProvidersSchema,
    { collapsed: {} },
  )

  const scopes = createMemo(() =>
    (data.location.provider.list() ?? []).flatMap((provider) =>
      (
        integrations.list().find((item) => item.id === (provider.integrationID ?? provider.id))?.connections ??
        definitions.list()?.definitions.find((item) => item.providerID === provider.id)?.connections ??
        []
      ).map((connection) => ({
        providerID: provider.id,
        connection:
          connection.type === "credential"
            ? { type: "credential" as const, id: connection.id }
            : { type: "env" as const, name: connection.name },
        name: connection.type === "credential" ? connection.label : connection.name,
      })),
    ),
  )

  createEffect(() => {
    const api = serverSdk.api
    const selected = scopes()
    if (serverSdk.connection.status() !== "connected") return
    untrack(() => {
      void Promise.all(
        selected.map((scope) => data.location.model.catalog.sync(scope.providerID, scope.connection)),
      ).catch((error: unknown) => {
        if (lifetime.active && api === serverSdk.api)
          setRead("error", error instanceof Error ? error.message : String(error))
      })
    })
  })

  const list = useFilteredList<ModelItem>({
    items: () => [
      ...models.list().filter((item) => !scopes().some((scope) => scope.providerID === item.provider.id)),
      ...scopes().flatMap((scope) => {
        const provider = normalizeProviderList(
          data.location.provider.list() ?? [],
          data.location.model.catalog.get(scope.providerID, scope.connection) ?? [],
        ).all.get(scope.providerID)
        return provider
          ? Object.values(provider.models).map((model) => ({
              ...model,
              provider,
              connection: scope.connection,
              connectionName: scope.name,
              name: model.name.replace("(latest)", "").trim(),
              latest: model.name.includes("(latest)"),
            }))
          : []
      }),
    ],
    key: (x) => JSON.stringify([x.provider.id, x.id, x.connection && connectionRefKey(x.connection)]),
    filterKeys: ["provider.name", "name", "id", "connectionName"],
    sortBy: (a, b) => a.name.localeCompare(b.name),
    groupBy: (x) => x.provider.id,
    sortGroupsBy: sortProviderGroups,
  })

  const searching = () => list.filter().length > 0
  const expanded = (key: string) => searching() || !store.collapsed[key]

  function ModelRows(props: { items: ModelItem[] }) {
    return (
      <SettingsList variant="catalog">
        <For each={props.items}>
          {(item) => {
            const key = { providerID: item.provider.id, modelID: item.id }

            return (
              <SettingsRow
                title={
                  <Tooltip placement="right-start" gutter={12} openDelay={0} value={<ModelTooltip model={item} v2 />}>
                    <span tabIndex={0}>{item.name}</span>
                  </Tooltip>
                }
                description={[item.api.id, item.connectionName].filter(Boolean).join(" · ")}
              >
                <div class="flex items-center gap-3">
                  <Show
                    when={definitions
                      .list()
                      ?.definitions.some(
                        (d) => d.providerID === key.providerID && d.delegatedModelIDs?.includes(key.modelID),
                      )}
                  >
                    <DelegatedModelSetting list={definitions.list()!} model={key} />
                  </Show>
                  <Show when={editable(item)}>
                    <Button
                      size="small"
                      variant="ghost"
                      onClick={() => edit(item)}
                      aria-label={language.t("provider.model.edit", { model: item.name })}
                    >
                      {language.t("common.edit")}
                    </Button>
                  </Show>
                  <Switch
                    checked={models.visible(key)}
                    onChange={(checked) => models.setVisibility(key, checked)}
                    hideLabel
                  >
                    {item.name}
                  </Switch>
                </div>
              </SettingsRow>
            )
          }}
        </For>
      </SettingsList>
    )
  }

  return (
    <>
      <div class="settings-tab-header settings-tab-header--stacked">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.models.title")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.models.description")}</span>
          </div>
        </div>
        <SettingsSearchField
          value={list.filter()}
          active={props.active ?? true}
          onInput={list.onInput}
          placeholder={language.t("dialog.model.search.placeholder")}
        />
      </div>

      <div class="settings-tab-body settings-models">
        <SettingsModelGroups active={props.active} search={list.filter()} onOpenRouting={props.onOpenRouting} />
        <Show when={read.error}>
          <p role="alert" class="text-13-regular text-text-base">
            {read.error}
          </p>
        </Show>
        <Show
          when={!list.grouped.loading}
          fallback={
            <div class="settings-models-status">
              {language.t("common.loading")}
              {language.t("common.loading.ellipsis")}
            </div>
          }
        >
          <Show
            when={list.flat().length > 0}
            fallback={
              <Show
                when={list.filter()}
                fallback={<div class="settings-models-status">{language.t("dialog.model.empty")}</div>}
              >
                <div class="settings-tab-search-empty">
                  <SettingsSearchEmpty query={list.filter()} />
                </div>
              </Show>
            }
          >
            <ProviderModelSections
              groups={list.grouped.latest}
              expanded={expanded}
              disabled={searching()}
              onExpandedChange={(key, value) => setStore("collapsed", key, !value)}
              rows={(items) => <ModelRows items={items} />}
            />
          </Show>
        </Show>
      </div>
    </>
  )
}
