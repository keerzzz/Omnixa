import type { ConfigDelegatedModel, LocationRef, ProviderDefinitionList } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Select } from "@omnixa/ui/select"
import { createMemo, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { useLanguage } from "@/runtime/i18n/language"

export function DelegatedModelSetting(props: {
  list: ProviderDefinitionList
  location?: LocationRef
  model?: { providerID: string; modelID: string }
}) {
  const language = useLanguage()
  const sdk = useServerSDK()
  const definitions = useData().location.provider.definition
  const [state, set] = createStore({ saving: false, error: "", revision: 1 })

  const options = createMemo(() =>
    props.list.definitions.flatMap((item) => {
      if (props.model && props.model.providerID !== item.providerID) return []

      return (item.delegatedModelIDs ?? [])
        .filter((id) => !props.model || props.model.modelID === id)
        .flatMap((modelID) =>
          item.connections.flatMap((account) =>
            account.type === "credential" && account.method === "key" && account.status?.status !== "needs_auth"
              ? [
                  {
                    providerID: item.providerID,
                    modelID,
                    credentialID: account.id,
                    label: `${item.definition.name ?? item.providerID} · ${item.definition.models?.[modelID]?.name ?? modelID} · ${account.label}`,
                  },
                ]
              : [],
          ),
        )
    }),
  )

  const current = () => props.list.delegatedModel

  const same = (a: ConfigDelegatedModel, b: ConfigDelegatedModel) =>
    a.providerID === b.providerID && a.modelID === b.modelID && a.credentialID === b.credentialID

  const selected = () => options().find((option) => current() && same(option, current()!))

  async function save(value: ConfigDelegatedModel | null) {
    if (state.saving) return
    const api = sdk.api
    const location = props.location
    set({ saving: true, error: "" })

    try {
      await api.config.update({ delegated_cli_model: value })

      if (api !== sdk.api) return
      definitions.invalidate(location)
      await definitions.sync(location)
      const actual = definitions.list(location)?.delegatedModel

      if (value ? !actual || !same(actual, value) : actual !== null)
        set("error", language.t("provider.delegated.readback"))
    } catch {
      if (api === sdk.api) set("error", language.t("common.requestFailed"))
    } finally {
      set({ saving: false, revision: state.revision + 1 })
    }
  }

  return (
    <Show when={props.list.delegatedModel !== undefined && (!props.model || options().length)}>
      <div class="flex min-w-0 flex-col gap-2">
        <Show when={!props.model}>
          <h3 class="settings-section-title">{language.t("provider.delegated.title")}</h3>
          <p class="text-13-regular text-text-weak">{language.t("provider.delegated.description")}</p>
        </Show>
        <div class="flex flex-wrap items-center gap-2">
          <Show when={state.revision} keyed>
            {(_revision) => (
              <Select
                options={options()}
                current={selected()}
                value={(item) => JSON.stringify([item.providerID, item.modelID, item.credentialID])}
                label={(item) => item.label}
                placeholder={language.t(props.model ? "provider.delegated.assign" : "provider.delegated.choose")}
                aria-label={language.t("provider.delegated.title")}
                disabled={!options().length || state.saving}
                onSelect={(item) => {
                  if (item && (!current() || !same(current()!, item)))
                    void save({ providerID: item.providerID, modelID: item.modelID, credentialID: item.credentialID })
                }}
              />
            )}
          </Show>
          <Show when={!props.model && current()}>
            {(value) => (
              <>
                <Show when={!selected()}>
                  <span role="status">
                    {language.t("provider.delegated.unavailable", {
                      model: `${value().providerID}/${value().modelID}`,
                    })}
                  </span>
                </Show>
                <Button variant="ghost" size="small" disabled={state.saving} onClick={() => void save(null)}>
                  {language.t("provider.delegated.clear")}
                </Button>
              </>
            )}
          </Show>
        </div>
        <Show when={state.error}>
          <p role="alert">{state.error}</p>
        </Show>
      </div>
    </Show>
  )
}
