import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { SettingsPage } from "@omnixa/gui-extensions/sdk"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Button } from "@omnixa/ui/button"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useExtensionHost } from "./host"
import { applyRevocationToStatus, resolvePendingControls } from "./package-controls-state"

/** The target belongs to this window. No implicit selection, activation, recovery or write on mount. */
export function PackageControls(props: {
  preview?: GuiExtension.Preview
  file?: File
  sourceBytes?: Uint8Array
  sourceDirectory?: LocalPackage.DirectorySnapshot
}) {
  const manager = usePlatform().extensions?.manager
  const language = useLanguage()
  const host = useExtensionHost()
  const [connection, setConnection] = createSignal<LocalPackage.Connection>()
  const [directory, setDirectory] = createSignal("")
  const [status, setStatus] = createSignal<LocalPackage.Status>()
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  const [errorKey, setErrorKey] = createSignal<"notConfirmed" | "contentChanged">("notConfirmed")
  const [managingId, setManagingId] = createSignal<string>()
  const [keptConflicts, setKeptConflicts] = createSignal<Record<string, string>>({})
  let generation = 0
  let revocation = 0

  const activeManagementPage = createMemo(() => {
    const id = managingId()
    const current = status()
    if (!id || !current) return undefined
    const row = current.desktop.find((item) => item.selected.id === id)
    const declaredPage = row?.selected.management?.page
    if (!row?.enabled || !declaredPage) return undefined
    const serverReady = current.serverPackages?.some(
      (entry) =>
        entry.id === id &&
        entry.digest === row.selected.digest &&
        entry.status === "active" &&
        Boolean(entry.activationGeneration),
    )
    if (!serverReady || !current.mounted?.includes(row.selected.digest)) return undefined
    return host
      .items(SettingsPage)
      .find((item) => item.extension === id && item.value.id === declaredPage && item.value.pluginOnly)
  })

  const approvedSet = () => {
    const channel = connection()
    if (!channel) return undefined
    const list = [...(channel.approvedDigest ? [channel.approvedDigest] : []), ...(channel.approvedDigests ?? [])]
    return list.length ? list : undefined
  }
  onMount(() => {
    const unsubscribe = manager?.onPackageRevoked?.((instance, revokedDirectory, packageID, revokedDigest) => {
      if (
        !directory() ||
        connection()?.instance !== instance ||
        (revokedDirectory !== undefined && revokedDirectory !== directory())
      )
        return
      // A withdrawal can precede a write's reply. Invalidate affected window receipts without starting another request.
      if (packageID === undefined) revocation++
      setStatus((current) => applyRevocationToStatus(current, packageID, revokedDigest))
    })
    onCleanup(() => {
      generation++
      unsubscribe?.()
    })
    void connect()
  })
  async function connect() {
    const order = ++generation
    setConnection(undefined)
    setDirectory("")
    setStatus(undefined)
    setFailed(false)
    const next = await manager?.connection?.().catch(() => null)
    if (next && order === generation) setConnection(next)
  }
  async function run(
    operation: LocalPackage.Action | { action: "export"; digest: string },
    installSource?: { file?: File; bytes?: Uint8Array; sourceDirectory?: LocalPackage.DirectorySnapshot },
  ) {
    const channel = connection()
    if (!channel || !directory() || !manager?.managePackage || busy()) return
    const target = { server: channel.server, instance: channel.instance, directory: directory() }
    const order = ++generation
    const observedRevocation = revocation
    setBusy(true)
    setFailed(false)
    setErrorKey("notConfirmed")
    try {
      if (operation.action === "export") {
        await manager.exportPackage?.({ ...target, digest: operation.digest })
        return
      }
      const bytes = installSource?.bytes
        ? new Uint8Array(installSource.bytes)
        : installSource?.file
          ? new Uint8Array(await installSource.file.arrayBuffer())
          : undefined
      if (
        order !== generation ||
        (installSource &&
          (installSource.file !== props.file ||
            installSource.bytes !== props.sourceBytes ||
            operation.action !== "install" ||
            props.preview?.contentDigest !== operation.digest))
      )
        return
      const next = await manager.managePackage({
        ...target,
        operation:
          bytes && operation.action === "install"
            ? {
                ...operation,
                source: bytes,
                ...(installSource?.sourceDirectory ? { sourceDirectory: installSource.sourceDirectory } : {}),
                ...(installOrigin(props.preview?.origin) ? { origin: installOrigin(props.preview?.origin) } : {}),
              }
            : operation,
      })
      if (next.instance !== target.instance || next.location.directory !== target.directory)
        throw new Error("wrongTarget")
      if (order === generation) setStatus(observedRevocation === revocation ? next : { ...next, mounted: [] })
    } catch (error) {
      if (order === generation) {
        const code = error instanceof Error && "code" in error ? error.code : undefined
        setErrorKey(code === "contentChanged" ? "contentChanged" : "notConfirmed")
        setFailed(true)
        if (operation.action !== "list" && operation.action !== "export") {
          // Read-only refresh so any persisted pending switch/restore remains visible with recovery controls.
          const latest = await manager
            .managePackage({ ...target, operation: { action: "list" } })
            .catch(() => undefined)
          if (
            order === generation &&
            latest &&
            latest.instance === target.instance &&
            latest.location.directory === target.directory
          ) {
            setStatus(latest)
          } else if (order === generation) {
            setStatus(undefined)
          }
        } else {
          setStatus(undefined)
        }
      }
    } finally {
      if (order === generation) setBusy(false)
    }
  }
  const select = (value: string) => {
    setManagingId(undefined)
    setKeptConflicts({})
    setDirectory(value)
    setStatus(undefined)
    setFailed(false)
    if (value) void run({ action: "list" })
  }
  function matches(id: string) {
    const result = status()
    if (!result || result.pending.some((row) => row.id === id)) return false
    const local = result.desktop.find((row) => row.selected.id === id)
    const remote = result.packages.find((row) => row.selected.id === id)
    return (
      local?.enabled === remote?.enabled &&
      local?.selected.digest === remote?.selected.digest &&
      local?.candidate?.digest === remote?.candidate?.digest &&
      local?.recovery?.digest === remote?.recovery?.digest
    )
  }
  const candidate = () => {
    const preview = props.preview
    const manifest = preview?.manifest
    if (
      !preview ||
      (!props.file && !props.sourceBytes) ||
      manifest?.schema !== "omnixa.local-package/1" ||
      !GuiExtension.installable(preview, approvedSet())
    )
      return undefined
    if (!matches(manifest.id)) return undefined
    return { id: manifest.id, version: manifest.version, digest: preview.contentDigest }
  }
  const action = (verb: LocalPackage.Verb, release: LocalPackage.Release) => (
    <Button
      size="small"
      variant="outline"
      disabled={busy()}
      onClick={() => void run({ action: verb, id: release.id, version: release.version, digest: release.digest })}
    >
      {language.t(`settings.extensionCenter.${verb}`)}
    </Button>
  )
  return (
    <Show
      when={connection()}
      fallback={
        <Show when={props.preview}>
          <p class="text-13-regular text-text-weak">
            {language.t("settings.extensionCenter.authorizationUnavailable")}
          </p>
          <p class="text-13-regular text-text-weak">{language.t("settings.extensionCenter.targetPending")}</p>
        </Show>
      }
    >
      {(channel) => (
        <div class="flex min-w-0 flex-col gap-3 text-13-regular" aria-busy={busy()}>
          <bdi dir="ltr" class="break-all font-mono">
            {channel().server}
          </bdi>
          <label class="flex flex-col gap-2">
            {language.t("settings.extensionCenter.target")}
            <select
              class="max-w-full rounded-md border border-border-weak-base bg-surface-base p-2"
              dir="ltr"
              value={directory()}
              disabled={busy()}
              onChange={(event) => select(event.currentTarget.value)}
            >
              <option value="">{language.t("settings.extensionCenter.chooseTarget")}</option>
              <For each={channel().directories}>{(path) => <option value={path}>{path}</option>}</For>
            </select>
          </label>
          <Show
            when={
              props.preview?.manifest.schema === "omnixa.local-package/1" &&
              GuiExtension.executableKind(props.preview.manifest)
            }
          >
            <p role="status" class="text-13-regular text-text-weak">
              {language.t(
                GuiExtension.isApprovedDigest(props.preview?.contentDigest ?? "", approvedSet())
                  ? "settings.extensionCenter.approvedDigest"
                  : "settings.extensionCenter.approvalRequired",
              )}
            </p>
          </Show>
          <Show when={failed()}>
            <p role="alert">{language.t(`settings.extensionCenter.${errorKey()}`)}</p>
            <div>
              <Button size="small" onClick={() => void connect()}>
                {language.t("settings.extensionCenter.reconnect")}
              </Button>
            </div>
          </Show>
          <Show when={directory()}>
            <div>
              <Button variant="outline" size="small" disabled={busy()} onClick={() => void run({ action: "list" })}>
                {language.t("settings.extensionCenter.refresh")}
              </Button>
            </div>
          </Show>
          <Show when={status()}>
            {(result) => (
              <>
                <bdi dir="ltr" class="break-all font-mono">
                  {result().location.project.id} · {result().location.directory}
                </bdi>
                <Show when={candidate()}>
                  {(item) => (
                    <div class="flex flex-col gap-2">
                      <p class="text-13-regular text-text-weak">
                        {language.t("settings.extensionCenter.installOutcome")}
                      </p>
                      <Button
                        size="small"
                        variant="contrast"
                        disabled={busy()}
                        onClick={() =>
                          void run(
                            { action: "install", ...item() },
                            {
                              file: props.file,
                              bytes: props.sourceBytes,
                              sourceDirectory: props.sourceDirectory,
                            },
                          )
                        }
                      >
                        {language.t("settings.extensionCenter.install")}
                      </Button>
                    </div>
                  )}
                </Show>
                <For each={result().pending}>
                  {(item) => {
                    const controls = () =>
                      resolvePendingControls(
                        item,
                        result().desktop.find((row) => row.selected.id === item.id),
                        approvedSet(),
                        result().windowConflicts,
                      )
                    return (
                      <div class="flex flex-col gap-2" data-pending-package={item.id}>
                        <span>{language.t("settings.extensionCenter.unfinished")}</span>
                        <bdi dir="ltr" class="break-all">
                          {item.id} · {item.version} · {language.t(`settings.extensionCenter.${item.action}`)}
                        </bdi>
                        <Show when={controls().waitingForWindow}>
                          <span class="text-13-regular text-text-weak">
                            {language.t("settings.extensionCenter.waitingForWindow")}
                          </span>
                        </Show>
                        <Show when={controls().error && !controls().windowConflict ? controls().error : undefined}>
                          {(reason) => (
                            <code class="break-all text-11-regular text-text-weak" dir="ltr">
                              {reason()}
                            </code>
                          )}
                        </Show>
                        <Show when={controls().canResume ? controls().windowConflict : undefined}>
                          {(conflict) => (
                            <div
                              class="flex flex-col gap-2 rounded-md border border-border-weak-base p-2"
                              role="alert"
                              data-window-conflict={item.id}
                            >
                              <p class="text-13-regular">
                                {language.t("settings.extensionCenter.windowVersionConflict", {
                                  current: conflict().currentVersion,
                                  target: conflict().targetVersion,
                                })}
                              </p>
                              <Show when={keptConflicts()[item.id] === item.digest}>
                                <p class="text-12-regular text-text-weak">
                                  {language.t("settings.extensionCenter.windowVersionConflictKept", {
                                    current: conflict().currentVersion,
                                  })}
                                </p>
                              </Show>
                              <div class="flex flex-wrap gap-2">
                                <Button
                                  size="small"
                                  variant="contrast"
                                  data-action="switch-window-release"
                                  disabled={busy()}
                                  onClick={() => {
                                    setKeptConflicts((prev) => {
                                      const next = { ...prev }
                                      delete next[item.id]
                                      return next
                                    })
                                    void run({
                                      id: item.id,
                                      digest: item.digest,
                                      version: item.version,
                                      action: item.action,
                                      replaceWindow: true,
                                    })
                                  }}
                                >
                                  {language.t("settings.extensionCenter.switchWindowVersion")}
                                </Button>
                                <Button
                                  size="small"
                                  variant="outline"
                                  data-action="cancel-window-switch"
                                  disabled={busy()}
                                  onClick={() =>
                                    setKeptConflicts((prev) => ({
                                      ...prev,
                                      [item.id]: item.digest,
                                    }))
                                  }
                                >
                                  {language.t("common.cancel")}
                                </Button>
                              </div>
                            </div>
                          )}
                        </Show>
                        <div class="flex flex-wrap gap-2">
                          <Show
                            when={controls().canResume}
                            fallback={<span>{language.t("settings.extensionCenter.approvalRequired")}</span>}
                          >
                            <Show when={!controls().windowConflict}>
                              <Button
                                disabled={busy()}
                                size="small"
                                onClick={() =>
                                  void run({
                                    id: item.id,
                                    digest: item.digest,
                                    version: item.version,
                                    action: item.action,
                                  })
                                }
                              >
                                {language.t("settings.extensionCenter.resume")}
                              </Button>
                            </Show>
                          </Show>
                          <Show when={controls().restoreRelease}>{(prior) => action("restore", prior())}</Show>
                          <Show when={controls().restoreBlockedRelease}>
                            {(prior) => (
                              <span class="text-13-regular text-text-weak">
                                {prior().version} · {language.t("settings.extensionCenter.approvalRequired")}
                              </span>
                            )}
                          </Show>
                          <Show when={controls().disableRelease}>
                            {(targetRelease) => action("disable", targetRelease())}
                          </Show>
                          <Show when={controls().removeRelease}>{(selected) => action("remove", selected())}</Show>
                        </div>
                      </div>
                    )
                  }}
                </For>
                <For
                  each={result().packages.filter(
                    (row) =>
                      !result().desktop.some((local) => local.selected.id === row.selected.id) &&
                      !result().pending.some((item) => item.id === row.selected.id),
                  )}
                >
                  {(row) => (
                    <div class="flex flex-col gap-2">
                      <bdi dir="ltr" class="break-all">
                        {channel().server} · {row.selected.id} · {row.selected.version}
                      </bdi>
                      <span role="status">{language.t("settings.extensionCenter.unfinished")}</span>
                    </div>
                  )}
                </For>
                <For
                  each={result().desktop.filter((row) => !result().pending.some((item) => item.id === row.selected.id))}
                >
                  {(row) => {
                    const consistent = () => matches(row.selected.id)
                    const executable = GuiExtension.isExecutableCapabilities(row.selected.capabilities)
                    const hasWindow = row.selected.capabilities.some((cap) => cap.startsWith("window."))
                    const approved = () =>
                      !executable || GuiExtension.isApprovedDigest(row.selected.digest, approvedSet())
                    const serverEntry = () =>
                      result().serverPackages?.find(
                        (entry) => entry.id === row.selected.id && entry.digest === row.selected.digest,
                      )
                    const serverActive = () => result().active?.includes(row.selected.digest) ?? false
                    const windowMounted = () => result().mounted?.includes(row.selected.digest) ?? false
                    const windowConflict = () =>
                      result().windowConflicts?.find(
                        (conflict) => conflict.id === row.selected.id && conflict.targetDigest === row.selected.digest,
                      )
                    const needsServerActive = row.selected.capabilities.some(
                      (cap) =>
                        cap.startsWith("server.") || cap.startsWith("asset.") || cap === "window.session.compose",
                    )
                    const hasSettingsCap =
                      row.selected.capabilities.includes("window.settings") &&
                      row.selected.capabilities.includes("server.rpc") &&
                      Boolean(row.selected.management?.page)
                    const managementPage = () => {
                      const declaredPage = row.selected.management?.page
                      if (!declaredPage) return undefined
                      return host
                        .items(SettingsPage)
                        .find(
                          (item) =>
                            item.extension === row.selected.id &&
                            item.value.id === declaredPage &&
                            item.value.pluginOnly,
                        )
                    }
                    const canManage = () =>
                      hasSettingsCap &&
                      consistent() &&
                      row.enabled &&
                      windowMounted() &&
                      serverEntry()?.status === "active" &&
                      Boolean(serverEntry()?.activationGeneration) &&
                      Boolean(managementPage())
                    const state = () => {
                      if (!consistent()) return "unfinished"
                      if (!approved()) return "approvalRequired"
                      if (!row.enabled) return "disabled"
                      if (serverEntry()?.status === "policy_blocked") return "serverBlocked"
                      if (serverEntry()?.status === "failed") return "serverFailed"
                      if (needsServerActive && !serverActive()) return hasWindow ? "serverInactive" : "unverified"
                      if (hasWindow && !windowMounted()) return "waitingForWindow"
                      return "active"
                    }
                    return (
                      <div class="flex min-w-0 flex-col gap-2 border-t border-border-weak-base py-3">
                        <bdi dir="ltr" class="break-all text-14-medium">
                          {row.selected.name} · {row.selected.id} · {row.selected.version}
                        </bdi>
                        <code class="break-all text-11-regular text-text-weak" dir="ltr">
                          {row.selected.digest}
                        </code>
                        <div role="status">
                          <span>{language.t(`settings.extensionCenter.${state()}`)}</span>
                          <Show when={hasWindow && state() === "active"}>
                            <p class="text-13-regular text-text-weak">
                              {language.t("settings.extensionCenter.activeInWindow")}
                            </p>
                          </Show>
                        </div>
                        <Show when={consistent()}>
                          <Show when={executable && approved() && state() !== "active"}>
                            <p class="text-13-regular text-text-weak">
                              {language.t("settings.extensionCenter.enableOutcome")}
                            </p>
                          </Show>
                          <div class="flex flex-wrap gap-2">
                            <Show when={hasSettingsCap}>
                              <Button
                                size="small"
                                variant="contrast"
                                disabled={busy() || !canManage()}
                                onClick={() => setManagingId(row.selected.id)}
                              >
                                {language.t("settings.extensionCenter.manage")}
                              </Button>
                            </Show>
                            <Show when={state() !== "active" && approved() && !windowConflict()}>
                              {action("enable", row.selected)}
                            </Show>
                            <Show when={row.enabled || serverActive() || windowMounted()}>
                              {action("disable", row.selected)}
                            </Show>
                            <Show when={manager?.exportPackage && approved()}>
                              <Button
                                size="small"
                                variant="outline"
                                disabled={busy()}
                                onClick={() => void run({ action: "export", digest: row.selected.digest })}
                              >
                                {language.t("settings.extensionCenter.export")}
                              </Button>
                            </Show>
                            {action("remove", row.selected)}
                          </div>
                          <Show
                            when={windowConflict() && !windowMounted() && approved() ? windowConflict() : undefined}
                          >
                            {(conflict) => (
                              <div
                                class="flex flex-col gap-2 rounded-md border border-border-weak-base p-2"
                                role="alert"
                                data-window-conflict={conflict().id}
                              >
                                <p class="text-13-regular">
                                  {language.t("settings.extensionCenter.windowVersionConflict", {
                                    current: conflict().currentVersion,
                                    target: conflict().targetVersion,
                                  })}
                                </p>
                                <Show when={keptConflicts()[conflict().id] === conflict().targetDigest}>
                                  <p class="text-12-regular text-text-weak">
                                    {language.t("settings.extensionCenter.windowVersionConflictKept", {
                                      current: conflict().currentVersion,
                                    })}
                                  </p>
                                </Show>
                                <div class="flex flex-wrap gap-2">
                                  <Button
                                    size="small"
                                    variant="contrast"
                                    data-action="switch-window-release"
                                    disabled={busy()}
                                    onClick={() => {
                                      setKeptConflicts((prev) => {
                                        const next = { ...prev }
                                        delete next[conflict().id]
                                        return next
                                      })
                                      void run({
                                        action: "enable",
                                        id: row.selected.id,
                                        version: row.selected.version,
                                        digest: row.selected.digest,
                                        replaceWindow: true,
                                      })
                                    }}
                                  >
                                    {language.t("settings.extensionCenter.switchWindowVersion")}
                                  </Button>
                                  <Button
                                    size="small"
                                    variant="outline"
                                    data-action="cancel-window-switch"
                                    disabled={busy()}
                                    onClick={() =>
                                      setKeptConflicts((prev) => ({
                                        ...prev,
                                        [conflict().id]: conflict().targetDigest,
                                      }))
                                    }
                                  >
                                    {language.t("common.cancel")}
                                  </Button>
                                </div>
                              </div>
                            )}
                          </Show>
                          <Show when={hasSettingsCap && row.enabled && !canManage()}>
                            <p class="text-13-regular text-text-weak">
                              {language.t("settings.extensionCenter.manageUnavailable")}
                            </p>
                          </Show>
                          <p class="text-13-regular text-text-weak">
                            {language.t("settings.extensionCenter.disableOutcome")}
                          </p>
                          <p class="text-13-regular text-text-weak">
                            {language.t("settings.extensionCenter.removeOutcome")}
                          </p>
                          <For each={[row.candidate, row.recovery]}>
                            {(item, index) => (
                              <Show when={item}>
                                {(release) => (
                                  <div class="flex flex-wrap items-center gap-2">
                                    <bdi dir="ltr" class="break-all">
                                      {release().version} · {release().digest.slice(0, 12)}
                                    </bdi>
                                    {action(index() === 0 ? "switch" : "restore", release())}
                                  </div>
                                )}
                              </Show>
                            )}
                          </For>
                        </Show>
                      </div>
                    )
                  }}
                </For>
                <Show when={activeManagementPage()} keyed>
                  {(page) => (
                    <div
                      class="flex flex-col gap-3 rounded-md border border-border-weak-base p-3"
                      role="region"
                      aria-label={page.value.title}
                    >
                      <div class="flex items-center justify-between gap-2">
                        <h4 class="text-14-medium text-text-strong">{page.value.title}</h4>
                        <Button size="small" variant="ghost" onClick={() => setManagingId(undefined)}>
                          {language.t("common.close")}
                        </Button>
                      </div>
                      {page.value.render({ server: channel().server, directory: directory() })}
                    </div>
                  )}
                </Show>
              </>
            )}
          </Show>
        </div>
      )}
    </Show>
  )
}

function installOrigin(origin?: GuiExtension.SourceOrigin): LocalPackage.Origin | undefined {
  if (!origin) return undefined
  if (origin.kind === "archive") return { kind: "archive" }
  if (origin.kind === "directory") return { kind: "directory", builtFromSource: origin.builtFromSource }
  return {
    kind: "git",
    repository: origin.repository,
    ref: origin.ref,
    commit: origin.commit,
    ...(origin.objectFormat ? { objectFormat: origin.objectFormat } : {}),
    builtFromSource: origin.builtFromSource,
  }
}
