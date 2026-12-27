import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type {
  WebPanelBridgeClient,
  WebPanelInstalledSummary,
  WebPanelInstalledVersion,
  WebPanelPurgePreview,
} from "@omnixa/gui-extensions/sdk/bridge"
import { Button } from "@omnixa/ui/button"
import { useLanguage } from "@/runtime/i18n/language"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { useLayout } from "@/shell/state/layout"
import { useWebPanelRuntime, type WebPanelRuntime } from "./web-panel-host"
import { WebPanelManagementEntry, type ManagementTargetOption } from "./web-panel-management"

/**
 * Extension Center management surface for isolated `omnixa.gui-extension/2` Web Panels.
 * Preview/list work read-only; all mutations route to main-process native confirmation dialogs and apply to `/2` panels
 * in both development and packaged builds.
 */
export function WebPanelCenterSection() {
  const runtime = useWebPanelRuntime()

  if (!runtime.bridge) return null

  return <WebPanelCenterContent bridge={runtime.bridge} runtime={runtime} />
}

function WebPanelCenterContent(props: { readonly bridge: WebPanelBridgeClient; readonly runtime: WebPanelRuntime }) {
  const language = useLanguage()
  const servers = useServers()
  const global = useGlobal()
  const layout = useLayout()
  const id = createUniqueId()
  const bridge = props.bridge
  const runtime = props.runtime

  const knownDirectories = createMemo(() => {
    const dirs = new Set<string>()
    const selected = layout.home.selection()?.directory

    if (selected) dirs.add(selected)

    for (const conn of servers.list) {
      for (const project of servers.projects.forServer(ServerConnection.key(conn)).list()) {
        if (project.worktree) dirs.add(project.worktree)
      }
    }

    return [...dirs]
  })

  const [targetDir, setTargetDir] = createSignal("")
  const [file, setFile] = createSignal<File>()
  const [sourceBytes, setSourceBytes] = createSignal<Uint8Array>()
  const [preview, setPreview] = createSignal<GuiExtension.WebPanelPreview>()
  const [purgePreview, setPurgePreview] = createSignal<WebPanelPurgePreview>()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")

  let fileInput: HTMLInputElement | undefined

  const effectiveDir = () => targetDir().trim() || knownDirectories()[0] || ""
  const panels = () => runtime.state()?.panels ?? []

  const managementTargets = createMemo<readonly ManagementTargetOption[]>(() => {
    const selection = layout.home.selection()
    const targets: ManagementTargetOption[] = []

    for (const conn of servers.list) {
      const serverID = ServerConnection.key(conn)
      const attempt = global.serverCtx(serverID)?.sdk.connection.attempt()

      if (attempt === undefined) continue
      const directories = new Set<string>()

      if (selection?.server === serverID && selection.directory) directories.add(selection.directory)

      for (const project of servers.projects.forServer(serverID).list()) {
        if (project.worktree) directories.add(project.worktree)
      }

      for (const directory of directories) {
        targets.push({
          key: `${serverID}\n${attempt}\n${directory}`,
          serverID,
          serverAttempt: attempt,
          locationDirectory: directory,
        })
      }
    }

    return targets
  })

  const runPreview = async () => {
    const selected = file()

    if (!selected || busy()) return
    setBusy(true)
    setError("")
    setPreview(undefined)

    try {
      const bytes = new Uint8Array(await selected.arrayBuffer())
      const result = await bridge.preview(bytes)
      setPreview(result)
      setSourceBytes(bytes)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : language.t("settings.webPanel.actionFailed"))
    } finally {
      setBusy(false)
    }
  }

  const runMutation = async (fn: () => Promise<void | object>) => {
    if (busy()) return
    setBusy(true)
    setError("")

    try {
      await fn()
      await runtime.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : language.t("settings.webPanel.actionFailed"))
    } finally {
      setBusy(false)
    }
  }

  const installPreviewed = () => {
    const bytes = sourceBytes()
    const directory = effectiveDir()

    if (!bytes || !directory) return
    void runMutation(async () => {
      await bridge.install({ directory, source: bytes })
      setPreview(undefined)
      setSourceBytes(undefined)
      setFile(undefined)

      if (fileInput) fileInput.value = ""
    })
  }

  const statusLabel = (panel: WebPanelInstalledSummary) => {
    if (panel.blockedReason) return language.t("settings.webPanel.status.blocked", { reason: panel.blockedReason })

    if (panel.enabled) return language.t("settings.webPanel.status.enabled")

    return language.t("settings.webPanel.status.disabled")
  }

  const formatCaps = (caps: readonly string[]) =>
    caps.length > 0 ? caps.join(", ") : language.t("settings.webPanel.capabilitiesNone")

  const canMigrateFrom = (panel: WebPanelInstalledSummary, targetVersion: WebPanelInstalledVersion) =>
    panel.versions.filter((v) => v.contentDigest !== targetVersion.contentDigest && v.storageKeys > 0)

  return (
    <section class="settings-section flex flex-col gap-4" aria-labelledby={id + "-title"}>
      <div class="flex flex-col gap-1">
        <h3 id={id + "-title"} class="text-14-medium text-text-strong">
          {language.t("settings.webPanel.title")}
        </h3>
        <p class="text-13-regular text-text-weak">{language.t("settings.webPanel.description")}</p>
      </div>

      <div class="flex flex-col gap-2">
        <label for={id + "-dir"} class="text-13-medium text-text-strong">
          {language.t("settings.webPanel.targetDirectory")}
        </label>
        <input
          id={id + "-dir"}
          type="text"
          dir="ltr"
          list={id + "-dir-list"}
          value={effectiveDir()}
          placeholder={language.t("settings.webPanel.targetDirectoryPlaceholder")}
          disabled={busy()}
          class="max-w-full rounded-md border border-border-weak-base bg-surface-base p-2 text-13-regular font-mono"
          onInput={(event) => setTargetDir(event.currentTarget.value)}
        />
        <datalist id={id + "-dir-list"}>
          <For each={knownDirectories()}>{(dir) => <option value={dir} />}</For>
        </datalist>
      </div>

      <form
        class="flex flex-col gap-3 rounded-md border border-border-weak-base p-3"
        onSubmit={(event) => {
          event.preventDefault()
          void runPreview()
        }}
      >
        <label for={id + "-file"} class="text-13-medium text-text-strong">
          {language.t("settings.webPanel.fileLabel")}
        </label>
        <input
          id={id + "-file"}
          ref={fileInput}
          type="file"
          accept=".ocdx,.zip,application/zip"
          disabled={busy()}
          class="text-13-regular"
          onChange={(event) => {
            setFile(event.currentTarget.files?.[0])
            setPreview(undefined)
            setSourceBytes(undefined)
            setError("")
          }}
        />
        <div class="flex flex-wrap gap-2">
          <Button type="submit" size="small" variant="outline" disabled={!file() || busy()}>
            {language.t(busy() ? "settings.webPanel.previewing" : "settings.webPanel.previewButton")}
          </Button>
        </div>
        <Show when={preview()}>
          {(item) => (
            <div class="flex flex-col gap-2 border-t border-border-weak-base pt-3 text-13-regular">
              <div class="font-medium text-text-strong">
                <bdi dir="ltr">{item().manifest.id}</bdi> ·{" "}
                {language.t("settings.webPanel.versionRow", { version: item().manifest.version })}
              </div>
              <div class="font-mono text-12-regular text-text-weak break-all" dir="ltr">
                {language.t("settings.webPanel.digest")}: {item().contentDigest}
              </div>
              <div class="text-text-weak">
                {language.t("settings.webPanel.capabilities")}: {formatCaps(item().manifest.capabilities)}
              </div>
              <div>
                <Button
                  type="button"
                  size="small"
                  variant="contrast"
                  disabled={!effectiveDir() || busy()}
                  onClick={installPreviewed}
                >
                  {language.t("settings.webPanel.installDisabled")}
                </Button>
              </div>
            </div>
          )}
        </Show>
      </form>

      <Show when={error()}>
        <p role="alert" class="text-13-regular text-text-danger-base">
          {error()}
        </p>
      </Show>

      <Show
        when={panels().length > 0}
        fallback={<p class="text-13-regular text-text-weak">{language.t("settings.webPanel.empty")}</p>}
      >
        <div class="flex flex-col gap-3">
          <For each={panels()}>
            {(panel) => (
              <div class="flex flex-col gap-3 rounded-md border border-border-weak-base p-3 text-13-regular">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div class="font-medium text-text-strong">
                      <bdi dir="ltr">{panel.title}</bdi> (<bdi dir="ltr">{panel.id}</bdi>)
                    </div>
                    <div class="text-12-regular text-text-weak">{statusLabel(panel)}</div>
                  </div>
                  <Show when={panel.enabled}>
                    <Button
                      size="small"
                      variant="outline"
                      disabled={busy()}
                      onClick={() => void runMutation(() => bridge.disable(panel.id))}
                    >
                      {language.t("settings.webPanel.disable")}
                    </Button>
                  </Show>
                </div>

                <For each={panel.versions}>
                  {(ver) => (
                    <div class="flex flex-col gap-2 border-t border-border-weak-base pt-2">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="font-mono text-12-regular text-text-strong" dir="ltr">
                          {language.t("settings.webPanel.versionRow", { version: ver.version })} ·{" "}
                          {ver.contentDigest.slice(0, 16)}…
                          {ver.revokedAt !== undefined ? ` (${language.t("settings.webPanel.status.revoked")})` : ""}
                        </span>
                        <span class="text-12-regular text-text-weak">
                          {language.t("settings.webPanel.storageUsage", {
                            keys: String(ver.storageKeys),
                            bytes: String(ver.storageBytes),
                          })}
                        </span>
                      </div>
                      <div class="text-12-regular text-text-weak">
                        {language.t("settings.webPanel.capabilities")}: {formatCaps(ver.manifest.capabilities)}
                      </div>
                      <div class="flex flex-wrap gap-2">
                        <Button
                          size="small"
                          variant="outline"
                          disabled={!effectiveDir() || busy()}
                          onClick={() =>
                            void runMutation(() =>
                              bridge.authorize({
                                directory: effectiveDir(),
                                extensionId: panel.id,
                                contentDigest: ver.contentDigest,
                              }),
                            )
                          }
                        >
                          {language.t("settings.webPanel.authorize")}
                        </Button>
                        <Button
                          size="small"
                          variant="contrast"
                          disabled={!effectiveDir() || busy()}
                          onClick={() =>
                            void runMutation(() =>
                              bridge.enable({
                                directory: effectiveDir(),
                                extensionId: panel.id,
                                contentDigest: ver.contentDigest,
                                authorize: true,
                              }),
                            )
                          }
                        >
                          {language.t("settings.webPanel.authorizeAndEnable")}
                        </Button>
                        <Button
                          size="small"
                          variant="outline"
                          disabled={busy()}
                          onClick={() => void runMutation(() => bridge.revoke(panel.id, ver.contentDigest))}
                        >
                          {language.t("settings.webPanel.revoke")}
                        </Button>
                        <Button
                          size="small"
                          variant="ghost"
                          disabled={busy()}
                          onClick={() => void runMutation(() => bridge.remove(panel.id, ver.contentDigest))}
                        >
                          {language.t("settings.webPanel.remove")}
                        </Button>
                        <For each={canMigrateFrom(panel, ver)}>
                          {(sourceVer) => (
                            <Button
                              size="small"
                              variant="outline"
                              disabled={!effectiveDir() || busy()}
                              onClick={() =>
                                void runMutation(() =>
                                  bridge.migrateStorage({
                                    directory: effectiveDir(),
                                    extensionId: panel.id,
                                    fromDigest: sourceVer.contentDigest,
                                    toDigest: ver.contentDigest,
                                  }),
                                )
                              }
                            >
                              {language.t("settings.webPanel.migrateFrom", { version: sourceVer.version })}
                            </Button>
                          )}
                        </For>
                        <Show when={ver.storageKeys > 0}>
                          <Show
                            when={
                              purgePreview()?.extensionId === panel.id &&
                              purgePreview()?.contentDigest === ver.contentDigest
                            }
                            fallback={
                              <Button
                                size="small"
                                variant="ghost"
                                disabled={busy()}
                                onClick={() =>
                                  void bridge
                                    .previewPurge(panel.id, ver.contentDigest)
                                    .then((res) => setPurgePreview(res))
                                    .catch(() => undefined)
                                }
                              >
                                {language.t("settings.webPanel.purgePreview")}
                              </Button>
                            }
                          >
                            <Button
                              size="small"
                              variant="outline"
                              disabled={!effectiveDir() || busy()}
                              onClick={() =>
                                void runMutation(async () => {
                                  await bridge.purgeStorage({
                                    directory: effectiveDir(),
                                    extensionId: panel.id,
                                    contentDigest: ver.contentDigest,
                                  })
                                  setPurgePreview(undefined)
                                })
                              }
                            >
                              {language.t("settings.webPanel.purgeConfirm", {
                                keys: String(purgePreview()?.keyCount ?? 0),
                                bytes: String(purgePreview()?.totalBytes ?? 0),
                              })}
                            </Button>
                            <Button size="small" variant="ghost" onClick={() => setPurgePreview(undefined)}>
                              {language.t("settings.webPanel.cancelPurge")}
                            </Button>
                          </Show>
                        </Show>
                      </div>
                    </div>
                  )}
                </For>
                <Show
                  when={
                    panel.slot === "management_page" && panel.enabled && !!panel.activeDigest && !panel.blockedReason
                  }
                >
                  <WebPanelManagementEntry bridge={bridge} panel={panel} targets={managementTargets()} />
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  )
}
