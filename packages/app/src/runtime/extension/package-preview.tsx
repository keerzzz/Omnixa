import { createUniqueId, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Button } from "@omnixa/ui/button"
import { useLanguage } from "@/runtime/i18n/language"
import { PackageControls } from "./package-controls"
import { usePlatform } from "@/runtime/platform/platform"

type SourceMode = "archive" | "directory" | "git"

/** Preview only inspects the selected bytes or immutable snapshot. PackageControls owns explicit, target-specific actions. */
export function ExtensionPackagePreview() {
  const language = useLanguage()
  const bridge = usePlatform().extensions
  const id = createUniqueId()
  let fileInput: HTMLInputElement | undefined
  let request = 0
  let gitAbort: AbortController | undefined
  onCleanup(() => {
    request++
    gitAbort?.abort()
  })

  const [state, setState] = createStore<{
    mode: SourceMode
    file?: File
    sourceBytes?: Uint8Array
    sourceDirectory?: LocalPackage.DirectorySnapshot
    gitRepository: string
    gitRef: string
    preview?: GuiExtension.Preview
    pending: boolean
    error: string
    missing?: string
  }>({ mode: "archive", gitRepository: "", gitRef: "main", pending: false, error: "" })

  function resetPreview() {
    request++
    gitAbort?.abort()
    gitAbort = undefined
    setState({
      file: undefined,
      sourceBytes: undefined,
      sourceDirectory: undefined,
      pending: false,
      error: "",
      missing: undefined,
      preview: undefined,
    })

    if (fileInput) {
      fileInput.value = ""
    }
  }

  function applyError(cause: unknown) {
    const error = cause instanceof Error ? cause : undefined
    const code = error && "code" in error ? error.code : undefined

    if (code === "missingEntry" && error) setState("missing", error.message)

    const key =
      code === "missingEntry" ||
      code === "invalidManifest" ||
      code === "invalidPath" ||
      code === "invalidModule" ||
      code === "reserved" ||
      code === "tooLarge" ||
      code === "invalidSource" ||
      code === "invalidUrl" ||
      code === "unsupportedSource" ||
      code === "gitFailed" ||
      code === "gitRefNotFound" ||
      code === "aborted" ||
      code === "contentChanged"
        ? code
        : "previewFailed"

    setState("error", language.t(`settings.extensionCenter.${key}`))
  }

  async function previewArchive() {
    const file = state.file

    if (!file || !bridge?.manager.preview || state.pending) return
    const current = ++request
    setState({
      pending: true,
      error: "",
      missing: undefined,
      preview: undefined,
      sourceBytes: undefined,
      sourceDirectory: undefined,
    })

    if (file.size > GuiExtension.archiveLimit) {
      setState({ pending: false, error: language.t("settings.extensionCenter.tooLarge") })

      return
    }

    try {
      const bytes = new Uint8Array(await file.arrayBuffer())

      if (current !== request) return
      const result = await bridge.manager.preview(bytes)

      if (current !== request) return
      setState({ preview: result, sourceBytes: bytes })
    } catch (error) {
      if (current !== request) return
      applyError(error)
    } finally {
      if (current === request) setState("pending", false)
    }
  }

  async function previewDirectory() {
    if (!bridge?.manager.previewDirectory || state.pending) return
    const current = ++request
    setState({
      pending: true,
      error: "",
      missing: undefined,
      preview: undefined,
      sourceBytes: undefined,
      sourceDirectory: undefined,
    })

    try {
      const result = await bridge.manager.previewDirectory()

      if (current !== request || !result) return
      const directory = result.preview.origin?.kind === "directory" ? result.preview.origin.directory : undefined

      const sourceDirectory =
        directory && result.preview.sourceDigest ? { directory, sourceDigest: result.preview.sourceDigest } : undefined

      setState({ preview: result.preview, sourceBytes: result.source, sourceDirectory })
    } catch (error) {
      if (current !== request) return
      applyError(error)
    } finally {
      if (current === request) setState("pending", false)
    }
  }

  async function previewGit() {
    if (!bridge?.manager.previewGit || state.pending) return
    const repository = state.gitRepository.trim()
    const ref = state.gitRef.trim()

    if (!repository || !ref) {
      setState("error", language.t("settings.extensionCenter.invalidUrl"))

      return
    }

    const current = ++request
    gitAbort?.abort()
    const controller = new AbortController()
    gitAbort = controller
    setState({
      pending: true,
      error: "",
      missing: undefined,
      preview: undefined,
      sourceBytes: undefined,
      sourceDirectory: undefined,
    })

    try {
      const result = await bridge.manager.previewGit({ repository, ref }, controller.signal)

      if (current !== request) return
      setState({ preview: result.preview, sourceBytes: result.source })
    } catch (error) {
      if (current !== request) return
      applyError(error)
    } finally {
      if (gitAbort === controller) gitAbort = undefined

      if (current === request) setState("pending", false)
    }
  }

  function switchMode(next: SourceMode) {
    if (state.mode === next) return
    resetPreview()
    setState("mode", next)
  }

  function renderError() {
    return (
      <p id={id + "-error"} aria-live="polite" class="text-13-regular text-text-danger-base">
        {state.error}
        <Show when={state.missing}>
          {(path) => (
            <bdi class="block break-all" dir="ltr">
              {path()}
            </bdi>
          )}
        </Show>
      </p>
    )
  }

  return (
    <section class="settings-section">
      <h3 id={id + "-title"} class="text-14-medium text-text-strong">
        {language.t("settings.extensionCenter.preview")}
      </h3>
      <Show
        when={bridge?.manager.preview}
        fallback={
          <p class="text-13-regular text-text-weak">{language.t("settings.extensionCenter.previewUnavailable")}</p>
        }
      >
        <div class="flex flex-wrap gap-2" role="tablist" aria-label={language.t("settings.extensionCenter.preview")}>
          <Button
            type="button"
            role="tab"
            aria-selected={state.mode === "archive"}
            size="small"
            variant={state.mode === "archive" ? "contrast" : "outline"}
            disabled={state.pending}
            onClick={() => switchMode("archive")}
          >
            {language.t("settings.extensionCenter.sourceArchive")}
          </Button>
          <Show when={bridge?.manager.previewDirectory}>
            <Button
              type="button"
              role="tab"
              aria-selected={state.mode === "directory"}
              size="small"
              variant={state.mode === "directory" ? "contrast" : "outline"}
              disabled={state.pending}
              onClick={() => switchMode("directory")}
            >
              {language.t("settings.extensionCenter.sourceDirectory")}
            </Button>
          </Show>
          <Show when={bridge?.manager.previewGit}>
            <Button
              type="button"
              role="tab"
              aria-selected={state.mode === "git"}
              size="small"
              variant={state.mode === "git" ? "contrast" : "outline"}
              disabled={state.pending}
              onClick={() => switchMode("git")}
            >
              {language.t("settings.extensionCenter.sourceGit")}
            </Button>
          </Show>
        </div>

        <Show when={state.mode === "archive"}>
          <form
            aria-labelledby={id + "-title"}
            class="flex flex-col gap-3"
            onReset={() => {
              resetPreview()
              fileInput?.focus()
            }}
            onSubmit={(event) => {
              event.preventDefault()
              void previewArchive()
            }}
          >
            <label for={id + "-file"} class="text-13-medium">
              {language.t("settings.extensionCenter.file")}
            </label>
            <p id={id + "-hint"} class="text-13-regular text-text-weak">
              {language.t("settings.extensionCenter.previewHint")}
            </p>
            <input
              id={id + "-file"}
              ref={fileInput}
              name="archive"
              type="file"
              accept=".ocdx,.zip,application/zip"
              required
              disabled={state.pending}
              aria-describedby={state.error ? id + "-error" : id + "-hint"}
              aria-invalid={state.error ? true : undefined}
              class="text-13-regular"
              onChange={(event) =>
                setState({
                  file: event.currentTarget.files?.[0],
                  sourceBytes: undefined,
                  sourceDirectory: undefined,
                  error: "",
                  missing: undefined,
                  preview: undefined,
                })
              }
            />
            <div class="flex flex-wrap gap-2">
              <Button type="submit" size="small" variant="outline" disabled={state.pending}>
                {language.t(state.pending ? "settings.extensionCenter.previewing" : "settings.extensionCenter.preview")}
              </Button>
              <Show when={state.file}>
                <Button type="reset" variant="ghost" size="small">
                  {language.t("common.cancel")}
                </Button>
              </Show>
            </div>
            {renderError()}
          </form>
        </Show>

        <Show when={state.mode === "directory"}>
          <div class="flex flex-col gap-3">
            <p class="text-13-regular text-text-weak">{language.t("settings.extensionCenter.directoryHint")}</p>
            <div class="flex flex-wrap gap-2">
              <Button
                type="button"
                size="small"
                variant="outline"
                disabled={state.pending}
                onClick={() => void previewDirectory()}
              >
                {language.t(
                  state.pending ? "settings.extensionCenter.previewing" : "settings.extensionCenter.chooseDirectory",
                )}
              </Button>
              <Show when={state.preview}>
                <Button type="button" variant="ghost" size="small" onClick={() => resetPreview()}>
                  {language.t("common.cancel")}
                </Button>
              </Show>
            </div>
            {renderError()}
          </div>
        </Show>

        <Show when={state.mode === "git"}>
          <form
            aria-labelledby={id + "-title"}
            class="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void previewGit()
            }}
          >
            <p class="text-13-regular text-text-weak">{language.t("settings.extensionCenter.gitHint")}</p>
            <label class="flex flex-col gap-1 text-13-medium">
              {language.t("settings.extensionCenter.gitRepository")}
              <input
                type="text"
                dir="ltr"
                name="repository"
                placeholder="https://example.com/author/omnixa-plugin.git"
                value={state.gitRepository}
                disabled={state.pending}
                class="rounded-md border border-border-weak-base bg-surface-base px-2.5 py-1.5 font-mono text-13-regular"
                onInput={(event) => setState("gitRepository", event.currentTarget.value)}
              />
            </label>
            <label class="flex flex-col gap-1 text-13-medium">
              {language.t("settings.extensionCenter.gitRef")}
              <input
                type="text"
                dir="ltr"
                name="ref"
                placeholder="main / v0.1.0 / 40-char commit"
                value={state.gitRef}
                disabled={state.pending}
                class="rounded-md border border-border-weak-base bg-surface-base px-2.5 py-1.5 font-mono text-13-regular"
                onInput={(event) => setState("gitRef", event.currentTarget.value)}
              />
            </label>
            <div class="flex flex-wrap gap-2">
              <Button type="submit" size="small" variant="outline" disabled={state.pending}>
                {language.t(state.pending ? "settings.extensionCenter.previewing" : "settings.extensionCenter.preview")}
              </Button>
              <Show when={state.pending}>
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  onClick={() => {
                    gitAbort?.abort()
                  }}
                >
                  {language.t("common.cancel")}
                </Button>
              </Show>
              <Show when={!state.pending && state.preview}>
                <Button type="button" variant="ghost" size="small" onClick={() => resetPreview()}>
                  {language.t("common.cancel")}
                </Button>
              </Show>
            </div>
            {renderError()}
          </form>
        </Show>
      </Show>
      <Show when={state.preview} keyed>
        {(result) => (
          <div
            class="flex flex-col gap-3"
            role="region"
            aria-label={language.t("settings.extensionCenter.previewResult")}
          >
            <p role="status" class="text-13-regular">
              {language.t("settings.extensionCenter.previewReady")}
            </p>
            <Show
              when={result.manifest.schema === "omnixa.local-package/1" && GuiExtension.executableKind(result.manifest)}
            >
              <p class="text-13-regular text-text-weak">{language.t("settings.extensionCenter.composerPreview")}</p>
            </Show>
            <For each={result.issues}>
              {(issue) => <p class="text-13-medium">{language.t(`settings.extensionCenter.${issue}`)}</p>}
            </For>
            <dl class="flex flex-col gap-2 text-13-regular">
              <For each={previewRows(result, language.t, state.file?.name)}>
                {(item) => (
                  <div>
                    <dt class="text-text-weak">{language.t(item[0])}</dt>
                    <dd class="break-all font-mono" dir="ltr">
                      {item[1] ?? language.t("settings.extensionCenter.notDeclared")}
                    </dd>
                  </div>
                )}
              </For>
            </dl>
            <For each={result.unclassified}>
              {(path) => (
                <bdi class="break-all text-13-regular" dir="ltr">
                  {path}
                </bdi>
              )}
            </For>
            <details>
              <summary class="text-13-medium">{language.t("settings.extensionCenter.files")}</summary>
              <ul class="flex flex-col gap-2 py-2 text-13-regular">
                <For each={result.files}>
                  {(file) => (
                    <li>
                      <bdi class="break-all" dir="ltr">
                        {file.path}
                      </bdi>
                      <code class="block break-all text-text-weak" dir="ltr">
                        {file.digest}
                      </code>
                    </li>
                  )}
                </For>
              </ul>
            </details>
          </div>
        )}
      </Show>
      <PackageControls
        preview={state.preview}
        file={state.file}
        sourceBytes={state.sourceBytes}
        sourceDirectory={state.sourceDirectory}
      />
    </section>
  )
}

function previewRows(preview: GuiExtension.Preview, t: ReturnType<typeof useLanguage>["t"], name?: string) {
  const manifest = preview.manifest
  const local = manifest.schema === "omnixa.local-package/1" ? manifest : undefined
  const server = local?.server
  const origin = preview.origin

  const sourceLabel = () => {
    if (origin?.kind === "directory") return origin.directory

    if (origin?.kind === "git") return origin.repository + " (" + origin.ref + ")"

    return origin?.name ?? name
  }

  return [
    ["settings.extensionCenter.source", sourceLabel()],
    ...(origin?.kind === "git" ? [["settings.extensionCenter.gitCommit", origin.commit] as const] : []),
    ...(origin && origin.kind !== "archive"
      ? [
          [
            "settings.extensionCenter.builtFromSource",
            t(
              origin.builtFromSource
                ? "settings.extensionCenter.builtFromSourceYes"
                : "settings.extensionCenter.builtFromSourceNo",
            ),
          ] as const,
        ]
      : []),
    ["settings.extensionCenter.packageID", manifest.id],
    ["settings.extensionCenter.version", manifest.version],
    ...(preview.installedVersion
      ? [["settings.extensionCenter.installedVersion", preview.installedVersion] as const]
      : []),
    ["settings.extensionCenter.contentDigest", preview.contentDigest],
    ["settings.extensionCenter.requiredHost", local?.hostVersion],
    ["settings.extensionCenter.renderer", manifest.renderer],
    ["settings.extensionCenter.main", manifest.main],
    ["settings.extensionCenter.serverEntry", server && `${server.id} · ${server.entry}`],
    [
      "settings.extensionCenter.management",
      local?.management &&
        (local.management.page ? `${local.management.page} · ${local.management.rpc}` : local.management.rpc),
    ],
    [
      "settings.extensionCenter.assets",
      local?.assets.map((asset) => `${asset.kind} · ${asset.path}`).join(" / ") || undefined,
    ],
    ["settings.extensionCenter.capabilities", local?.capabilities.join(", ") || undefined],
    [
      "settings.extensionCenter.imports",
      [
        ...(manifest.imports?.renderer ?? []),
        ...(server?.imports ?? []),
        ...(manifest.schema === "omnixa.gui-extension/1" ? (manifest.imports.main ?? []) : []),
      ].join(", ") || undefined,
    ],
  ] as const
}
