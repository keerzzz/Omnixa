import { Badge } from "@omnixa/ui/badge"
import { createMemo, Show, type Component } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { useData } from "@/runtime/server/current"
import { useModels } from "@/providers/models/models"
import { SettingsSearchField } from "@/settings/search-field"
import { SettingsModelGroups } from "@/settings/models/groups"
import { describeDefaultSelection } from "./helpers"
import "@/settings/settings.css"

export const SettingsRouting: Component<{ active?: boolean }> = (props) => {
  const language = useLanguage()
  const data = useData()
  const models = useModels()
  const definition = data.location.model.group.definition
  const [state, setState] = createStore({ search: "" })

  const defaultSummary = createMemo(() => {
    const read = definition.list()

    if (!read?.defaultSelection) return undefined

    return describeDefaultSelection({
      selection: read.defaultSelection,
      effective: read.effective,
      definitions: read.definitions,
      findModel: (ref) => models.find(ref),
    })
  })

  return (
    <>
      <div class="settings-tab-header settings-tab-header--stacked">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.routing.title")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.routing.description")}</span>
          </div>
        </div>
        <SettingsSearchField
          value={state.search}
          active={props.active ?? true}
          onInput={(value) => setState("search", value)}
          placeholder={language.t("settings.routing.search.placeholder")}
        />
      </div>

      <div class="settings-tab-body settings-tab-body--sectioned settings-routing">
        <Show when={defaultSummary()}>
          {(summary) => {
            const label = () => {
              const current = summary()

              if (current.kind === "group") return language.t("model.group.selection", { name: current.name })

              return `${current.name} (${current.providerID})${current.variant ? ` · ${current.variant}` : ""}`
            }

            return (
              <section class="settings-section" aria-labelledby="settings-routing-default-heading">
                <div class="settings-routing-default">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <h3 id="settings-routing-default-heading" class="settings-section-title">
                      {language.t("settings.routing.default.title")}
                    </h3>
                    <Badge>{language.t("settings.routing.default.badge")}</Badge>
                  </div>
                  <p class="text-13-medium text-v2-text-text-base">{label()}</p>
                  <p class="text-12-regular text-v2-text-text-muted">
                    {language.t("settings.routing.default.readOnly")}
                  </p>
                </div>
              </section>
            )
          }}
        </Show>

        <SettingsModelGroups active={props.active} search={state.search} variant="routing" />
      </div>
    </>
  )
}
