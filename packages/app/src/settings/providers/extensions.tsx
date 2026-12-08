import { Component, For, Show, createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js"
import type { ExecutionSourceCatalogEntry } from "@omnixa/client/promise"
import { Icon } from "@omnixa/ui/icon"
import { Switch } from "@omnixa/ui/switch"
import { Tabs } from "@omnixa/ui/tabs"
import { useLanguage } from "@/runtime/i18n/language"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { useMcpToggle } from "@/providers/connect/mcp"
import { pluginLabels } from "@/providers/catalog/plugin"
import { ExternalLink } from "@/runtime/platform/external-link"
import { SettingsList } from "@/settings/list"
import type { SettingsView } from "@/settings/surface"
import "@/settings/settings.css"

interface McpRowItem {
  name: string
  enabled: boolean
}

interface PluginRowItem {
  name: string
}

export const SettingsExtensions: Component<{
  subtab?: SettingsView["subtab"]
  onSubtab: (value: SettingsView["subtab"]) => void
}> = (props) => {
  const language = useLanguage()
  const serverSdk = useServerSDK()
  const data = useData()

  const [mcpList, { refetch: refetchMcp }] = createResource(
    () => serverSdk.connection.status() === "connected",
    () => serverSdk.api.mcp.list().then((result) => result.data),
    { initialValue: [] },
  )

  const toggleMcp = useMcpToggle(() => undefined, refetchMcp)

  const mcps = createMemo<McpRowItem[]>(() => {
    return (mcpList.latest ?? []).map((server) => ({
      name: server.name,
      enabled: server.status.status === "connected",
    }))
  })

  const handleMcpToggle = (item: McpRowItem, checked: boolean) => {
    if (item.enabled === checked || toggleMcp.isPending) return
    toggleMcp.mutate(item.name)
  }

  const [pluginList] = createResource(
    () => serverSdk.connection.status() === "connected",
    () => serverSdk.api.plugin.list().then((result) => result.data),
    { initialValue: [] },
  )

  const plugins = createMemo<PluginRowItem[]>(() => pluginLabels(pluginList.latest ?? []).map((name) => ({ name })))

  const [togglingSource, setTogglingSource] = createSignal<string | undefined>(undefined)
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  createEffect(() => {
    if (serverSdk.connection.status() !== "connected") return
    void data.location.skill.sync().catch(() => undefined)
    void data.location.executionSource.sync().catch(() => undefined)
  })
  const skills = () => data.location.skill.list() ?? []
  const executionSources = () => data.location.executionSource.list() ?? []

  const handleExecutionSourceToggle = async (entry: ExecutionSourceCatalogEntry, checked: boolean) => {
    if (entry.id === "builtin" || entry.enabled === checked || togglingSource() === entry.id) return
    const owner = serverSdk.api
    setTogglingSource(entry.id)
    try {
      await data.location.executionSource.setEnabled(entry.id, checked)
    } finally {
      if (!disposed && serverSdk.api === owner) setTogglingSource(undefined)
    }
  }

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.tab.extensions")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.extensions.description")}</span>
          </div>
        </div>
      </div>

      <div class="settings-tab-body">
        <Tabs
          variant="pill"
          value={props.subtab ?? "mcps"}
          onChange={(value) => {
            if (value === "mcps" || value === "plugins" || value === "skills" || value === "execution-sources")
              props.onSubtab(value)
          }}
          class="settings-extensions-tabs settings-subtabs"
        >
          <Tabs.List>
            <Tabs.Trigger value="mcps">{language.t("settings.extensions.tab.mcps")}</Tabs.Trigger>
            <Tabs.Trigger value="plugins">{language.t("settings.extensions.tab.plugins")}</Tabs.Trigger>
            <Tabs.Trigger value="skills">{language.t("settings.extensions.tab.skills")}</Tabs.Trigger>
            <Tabs.Trigger value="execution-sources">Execution Sources</Tabs.Trigger>
          </Tabs.List>

          <Tabs.Content value="mcps">
            <div class="settings-section">
              <div class="flex items-center justify-between">
                <span class="settings-extension-heading text-13-medium">
                  {language.t("settings.extensions.availableAll")}
                </span>
                <span class="text-13-regular text-v2-text-text-muted">
                  {language.t("settings.extensions.manageConfig")}
                </span>
              </div>
              <SettingsList variant="catalog">
                <For each={mcps()}>
                  {(item) => (
                    <div class="settings-extension-row">
                      <div class="settings-extension-lead">
                        <Icon name="mcp" class="text-v2-icon-icon-muted shrink-0" />
                        <span class="settings-extension-name truncate">{item.name}</span>
                      </div>
                      <Switch checked={item.enabled} onChange={(checked) => handleMcpToggle(item, checked)} hideLabel>
                        {item.name}
                      </Switch>
                    </div>
                  )}
                </For>
              </SettingsList>
            </div>
          </Tabs.Content>

          <Tabs.Content value="plugins">
            <div class="settings-section">
              <div class="flex items-center justify-between">
                <span class="settings-extension-heading text-13-medium">
                  {language.t("settings.extensions.availableAll")}
                </span>
                <span class="text-13-regular text-v2-text-text-muted">
                  {language.t("settings.extensions.manageConfig")}
                </span>
              </div>
              <SettingsList variant="catalog">
                <For each={plugins()}>
                  {(plugin) => (
                    <div class="settings-extension-row">
                      <div class="settings-extension-lead">
                        <Icon name="cube" class="text-v2-icon-icon-muted shrink-0" />
                        <span class="settings-extension-name truncate">{plugin.name}</span>
                      </div>
                    </div>
                  )}
                </For>
              </SettingsList>
            </div>
          </Tabs.Content>

          <Tabs.Content value="skills">
            <div class="settings-section">
              <div class="flex items-center justify-between">
                <span class="settings-extension-heading text-13-medium">
                  {language.t("settings.extensions.availableAll")}
                </span>
                <ExternalLink
                  class="settings-extension-link text-13-regular"
                  href="https://github.com/keerzzz/Omnixa#readme"
                >
                  {language.t("settings.extensions.addSkills")}
                </ExternalLink>
              </div>
              <SettingsList variant="catalog">
                <For each={skills()}>
                  {(skill) => (
                    <div class="settings-extension-row">
                      <div class="settings-extension-lead">
                        <Icon name="post-skill" class="text-v2-icon-icon-muted shrink-0" />
                        <span class="settings-extension-name truncate">{skill.name}</span>
                      </div>
                    </div>
                  )}
                </For>
              </SettingsList>
            </div>
          </Tabs.Content>
          <Tabs.Content value="execution-sources">
            <div class="settings-section">
              <div class="flex items-center justify-between">
                <span class="settings-extension-heading text-13-medium">Execution Sources</span>
                <span class="text-13-regular text-v2-text-text-muted">Shared across Desktop, Web, CLI, and TUI</span>
              </div>
              <SettingsList variant="catalog">
                <For each={executionSources()}>
                  {(entry) => {
                    const summary = () => {
                      const status = entry.availability.status === "ready" ? "Ready" : entry.availability.reason
                      const version = entry.cliVersion ?? entry.sdkVersion
                      const producer = entry.verifiedProducer ? "verified" : "unverified"
                      return [status, version, producer].filter(Boolean).join(" · ")
                    }

                    return (
                      <div class="settings-extension-row" data-execution-source-setting={entry.id}>
                        <div class="settings-extension-lead min-w-0 flex-1">
                          <Icon name="cube" class="text-v2-icon-icon-muted shrink-0" />
                          <div class="flex min-w-0 flex-col">
                            <span class="settings-extension-name truncate">{entry.name}</span>
                            <span class="truncate text-11-regular text-v2-text-text-muted">{summary()}</span>
                          </div>
                        </div>
                        <Show
                          when={entry.id !== "builtin"}
                          fallback={<span class="text-11-regular text-v2-text-text-muted">Built-in</span>}
                        >
                          <Switch
                            checked={entry.enabled}
                            disabled={togglingSource() === entry.id}
                            onChange={(checked) => void handleExecutionSourceToggle(entry, checked)}
                            hideLabel
                          >
                            {entry.name}
                          </Switch>
                        </Show>
                      </div>
                    )
                  }}
                </For>
              </SettingsList>
            </div>
          </Tabs.Content>
        </Tabs>
      </div>
    </>
  )
}
