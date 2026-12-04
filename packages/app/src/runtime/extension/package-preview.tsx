import { createUniqueId, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import { Button } from "@omnixa/ui/button"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"

/** User-selected local bytes go only to the native archive inspector; no install or activation is requested. */
export function ExtensionPackagePreview() {
  const language = useLanguage()
  const bridge = usePlatform().extensions
  const id = createUniqueId()
  const live = { active: true }
  onCleanup(() => {
    live.active = false
  })
  const [state, setState] = createStore<{
    file?: File
    preview?: GuiExtension.Preview
    pending: boolean
    error: string
  }>({ pending: false, error: "" })

  async function preview() {
    const file = state.file
    if (!file || !bridge?.manager.preview || state.pending) return
    setState({ pending: true, error: "", preview: undefined })
    if (file.size > GuiExtension.archiveLimit) {
      setState({ pending: false, error: language.t("settings.extensionCenter.tooLarge") })
      return
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (!live.active) return
      const result = await bridge.manager.preview(bytes)
      if (!live.active) return
      setState("preview", result)
    } catch {
      if (!live.active) return
      setState("error", language.t("settings.extensionCenter.previewFailed"))
    } finally {
      if (live.active) setState("pending", false)
    }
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
        <form
          aria-labelledby={id + "-title"}
          class="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void preview()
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
            name="archive"
            type="file"
            accept=".ocdx,.zip,application/zip"
            required
            disabled={state.pending}
            aria-describedby={state.error ? id + "-error" : id + "-hint"}
            aria-invalid={state.error ? true : undefined}
            class="text-13-regular"
            onChange={(event) => setState({ file: event.currentTarget.files?.[0], error: "", preview: undefined })}
          />
          <Button type="submit" size="small" variant="outline" disabled={state.pending}>
            {language.t(state.pending ? "settings.extensionCenter.previewing" : "settings.extensionCenter.preview")}
          </Button>
          <p id={id + "-error"} aria-live="polite" class="text-13-regular text-text-danger-base">
            {state.error}
          </p>
        </form>
      </Show>
      <Show when={state.preview}>
        {(result) => (
          <div
            class="flex flex-col gap-3"
            role="region"
            aria-label={language.t("settings.extensionCenter.previewResult")}
          >
            <p role="status" class="text-13-regular">
              {language.t("settings.extensionCenter.previewReady")}
            </p>
            <dl class="flex flex-col gap-2 text-13-regular">
              <For
                each={
                  [
                    ["settings.extensionCenter.packageID", result().manifest.id],
                    ["settings.extensionCenter.version", result().manifest.version],
                    ["settings.extensionCenter.contentDigest", result().contentDigest],
                    ["settings.extensionCenter.renderer", result().manifest.renderer],
                    [
                      "settings.extensionCenter.main",
                      result().manifest.main ?? language.t("settings.extensionCenter.notDeclared"),
                    ],
                  ] as const
                }
              >
                {(item) => (
                  <div>
                    <dt class="text-text-weak">{language.t(item[0])}</dt>
                    <dd class="break-all font-mono" dir="ltr">
                      {item[1]}
                    </dd>
                  </div>
                )}
              </For>
            </dl>
            <p class="text-13-regular text-text-weak">
              {language.t("settings.extensionCenter.authorizationUnavailable")}
            </p>
            <Show when={result().manifest.main}>
              <p class="text-13-regular text-text-weak">{language.t("settings.extensionCenter.mainBlocked")}</p>
            </Show>
            <details>
              <summary class="text-13-medium">{language.t("settings.extensionCenter.files")}</summary>
              <ul class="flex flex-col gap-2 py-2 text-13-regular">
                <For each={result().files}>
                  {(file) => (
                    <li>
                      <bdi>{file.path}</bdi>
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
    </section>
  )
}
