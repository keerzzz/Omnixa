import { Component, For, Show, createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js"
import type { ExecutionSourceCatalogEntry } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { Switch } from "@omnixa/ui/switch"
import { Tabs } from "@omnixa/ui/tabs"
import { useLanguage } from "@/runtime/i18n/language"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { useMcpToggle } from "@/providers/connect/mcp"
import { ExecutionSourceIcon } from "@/providers/models/execution-source-icon"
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
  directory?: string
  subtab?: SettingsView["subtab"]
  onSubtab: (value: SettingsView["subtab"]) => void
}> = (props) => {
  const language = useLanguage()
  const serverSdk = useServerSDK()
  const data = useData()
  const location = createMemo(() => (props.directory ? { directory: props.directory } : undefined))

  const serverHost = () =>
    URL.canParse(serverSdk.url) ? new URL(serverSdk.url).host : language.t("settings.executionSources.server")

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
  const [togglingPreference, setTogglingPreference] = createSignal(false)
  const [refreshingSources, setRefreshingSources] = createSignal(false)
  const [sourceError, setSourceError] = createSignal<string | undefined>(undefined)
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  createEffect(() => {
    if (serverSdk.connection.status() !== "connected") return
    void data.location.skill.sync().catch(() => undefined)
    void data.location.executionSource.sync(location()).catch(() => undefined)
    void data.executionSource.preferences.sync().catch(() => undefined)
  })
  const skills = () => data.location.skill.list() ?? []
  const executionSources = () => data.location.executionSource.list(location()) ?? []
  const showInComposer = () => data.executionSource.preferences.get()?.showInComposer ?? true

  const handleShowInComposerToggle = async (checked: boolean) => {
    if (showInComposer() === checked || togglingPreference()) return
    const owner = serverSdk.api
    setTogglingPreference(true)
    setSourceError(undefined)

    try {
      await data.executionSource.preferences.set({ showInComposer: checked })
    } catch {
      if (!disposed && serverSdk.api === owner) setSourceError(language.t("common.requestFailed"))
    } finally {
      if (!disposed && serverSdk.api === owner) setTogglingPreference(false)
    }
  }

  const handleRefreshExecutionSources = async () => {
    if (refreshingSources()) return
    const owner = serverSdk.api
    const target = location()
    setRefreshingSources(true)
    setSourceError(undefined)

    try {
      const requests = executionSources().flatMap((entry) =>
        entry.id === "opencode" && !target
          ? []
          : (entry.snapshots ?? []).map(({ instanceID }) =>
              owner["server.executionSource"].discover({ sourceID: entry.id, instanceID, location: target }),
            ),
      )

      const results = await Promise.allSettled(requests)

      if (disposed || serverSdk.api !== owner) return
      data.location.executionSource.invalidate(target)
      await data.location.executionSource.sync(target)

      if (
        results.some((result) => result.status === "rejected") &&
        !disposed &&
        serverSdk.api === owner &&
        location() === target
      )
        setSourceError(language.t("composer.executionSource.refreshFailed"))
    } catch {
      if (!disposed && serverSdk.api === owner && location() === target)
        setSourceError(language.t("composer.executionSource.refreshFailed"))
    } finally {
      if (!disposed) setRefreshingSources(false)
    }
  }

  const handleExecutionSourceToggle = async (entry: ExecutionSourceCatalogEntry, checked: boolean) => {
    if (entry.id === "builtin" || entry.enabled === checked || togglingSource() === entry.id) return
    const owner = serverSdk.api
    setTogglingSource(entry.id)
    setSourceError(undefined)

    try {
      await data.location.executionSource.setEnabled(entry.id, checked, location())
    } catch {
      if (!disposed && serverSdk.api === owner) setSourceError(language.t("common.requestFailed"))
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
            <Tabs.Trigger value="execution-sources">
              {language.t("settings.extensions.tab.executionSources")}
            </Tabs.Trigger>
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
              <div class="flex items-center justify-between gap-2">
                <div class="flex min-w-0 flex-col gap-0.5">
                  <span class="settings-extension-heading text-13-medium">
                    {language.t("settings.executionSources.title")}
                  </span>
                  <span class="text-12-regular text-v2-text-text-muted">
                    {[serverHost(), props.directory].filter(Boolean).join(" · ")}
                  </span>
                  <span class="text-11-regular text-v2-text-text-muted">
                    {language.t("settings.executionSources.notice")}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  disabled={
                    refreshingSources() ||
                    !executionSources().some(
                      (entry) => entry.snapshots?.length && (entry.id !== "opencode" || props.directory),
                    )
                  }
                  onClick={() => void handleRefreshExecutionSources()}
                >
                  {language.t(
                    refreshingSources() ? "settings.executionSources.checking" : "settings.executionSources.refresh",
                  )}
                </Button>
              </div>
              <Show when={sourceError()}>
                {(message) => (
                  <p role="alert" class="text-12-regular text-text-feedback-error">
                    {message()}
                  </p>
                )}
              </Show>
              <SettingsList variant="catalog">
                <div class="settings-extension-row" data-execution-source-preference="showInComposer">
                  <div class="settings-extension-lead min-w-0 flex-1">
                    <Icon name="sliders" class="text-v2-icon-icon-muted shrink-0" />
                    <div class="flex min-w-0 flex-col">
                      <span class="settings-extension-name truncate">
                        {language.t("settings.executionSources.showInComposer.title")}
                      </span>
                      <span class="text-11-regular text-v2-text-text-muted">
                        {language.t("settings.executionSources.showInComposer.description")}
                      </span>
                    </div>
                  </div>
                  <Switch
                    checked={showInComposer()}
                    disabled={togglingPreference()}
                    onChange={(checked) => void handleShowInComposerToggle(checked)}
                    hideLabel
                  >
                    {language.t("settings.executionSources.showInComposer.title")}
                  </Switch>
                </div>
                <For each={executionSources()}>
                  {(entry) => {
                    const statusLabel = () => {
                      if (!entry.enabled) return language.t("settings.executionSources.status.disabled")

                      if (entry.availability.status === "ready")
                        return language.t("settings.executionSources.status.ready")

                      if (entry.availability.status === "missing_dependency")
                        return language.t("settings.executionSources.status.missingDependency")

                      if (entry.availability.status === "protocol_incompatible")
                        return language.t("settings.executionSources.status.protocolIncompatible")

                      if (entry.availability.status === "unverified_producer")
                        return language.t("settings.executionSources.status.unverifiedProducer")

                      return language.t("settings.executionSources.status.unavailable")
                    }

                    return (
                      <div class="settings-extension-row" data-execution-source-setting={entry.id}>
                        <div class="settings-extension-lead min-w-0 flex-1">
                          <ExecutionSourceIcon sourceID={entry.id} size={18} class="text-v2-icon-icon-base" />
                          <div class="flex min-w-0 flex-col">
                            <span class="settings-extension-name truncate">{entry.name}</span>
                            <span class="text-11-regular text-v2-text-text-muted">
                              {[statusLabel(), entry.protocolVersion].filter(Boolean).join(" · ")}
                            </span>
                            <Show
                              when={entry.id === "opencode" && !props.directory}
                              fallback={
                                <For each={entry.snapshots}>
                                  {(snapshot) => {
                                    const instance = entry.instances.find((item) => item.id === snapshot.instanceID)

                                    const details = () =>
                                      [
                                        entry.instances.length > 1 ? instance?.label : undefined,
                                        !instance?.available
                                          ? language.t("settings.executionSources.status.missingDependency")
                                          : undefined,
                                        language.t(`settings.executionSources.${snapshot.status}`),
                                        snapshot.error
                                          ? language.t(`settings.executionSources.${snapshot.error}`)
                                          : undefined,
                                        snapshot.cliVersion ? `CLI ${snapshot.cliVersion}` : undefined,
                                        language.t("settings.executionSources.count", {
                                          count: snapshot.models.length,
                                        }),
                                        snapshot.succeededAt
                                          ? language.t("settings.executionSources.lastSuccess", {
                                              time: new Date(snapshot.succeededAt).toLocaleString(),
                                            })
                                          : undefined,
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")

                                    return (
                                      <span
                                        data-execution-source-snapshot={snapshot.instanceID}
                                        class="text-11-regular text-v2-text-text-muted"
                                      >
                                        {refreshingSources()
                                          ? language.t("settings.executionSources.checking")
                                          : details()}
                                      </span>
                                    )
                                  }}
                                </For>
                              }
                            >
                              <span class="text-11-regular text-v2-text-text-muted">
                                {language.t("settings.executionSources.chooseProject", { source: entry.name })}
                              </span>
                            </Show>
                            <Show when={entry.capabilities.streaming === "unverified"}>
                              <span class="text-11-regular text-v2-text-text-muted">
                                {language.t("settings.executionSources.discoveryOnly")}
                              </span>
                            </Show>
                            <Show when={entry.capabilities.slashCommands === "unsupported"}>
                              <span class="text-11-regular text-v2-text-text-muted">
                                {language.t("settings.executionSources.acpLimits")}
                              </span>
                            </Show>
                          </div>
                        </div>
                        <Show
                          when={entry.id !== "builtin"}
                          fallback={
                            <span class="text-11-regular text-v2-text-text-muted">
                              {language.t("settings.executionSources.builtinBadge")}
                            </span>
                          }
                        >
                          <Switch
                            checked={entry.enabled}
                            disabled={
                              togglingSource() === entry.id ||
                              (!entry.enabled && entry.capabilities.streaming === "unverified")
                            }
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
