import type { ModelSourceMetadata } from "@omnixa/client/promise"
import { createMemo, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { commonModalities } from "./model-override"

export function ModelProperties(props: { metadata: ModelSourceMetadata }) {
  const language = useLanguage()

  const properties = createMemo(() => {
    const metadata = props.metadata

    const types = (values?: readonly string[]) =>
      values
        ?.map((value) => {
          const known = commonModalities.find((item) => item === value)

          return known ? language.t("model.input." + known) : value
        })
        .join(", ") || (values ? language.t("provider.model.modalities.none") : undefined)

    const tools = metadata.capabilities?.tools

    const fields = {
      context: metadata.limit?.context?.toLocaleString(language.intl()),
      inputLimit: metadata.limit?.input?.toLocaleString(language.intl()),
      outputLimit: metadata.limit?.output?.toLocaleString(language.intl()),
      input: types(metadata.capabilities?.input),
      output: types(metadata.capabilities?.output),
      tools:
        tools === undefined
          ? undefined
          : language.t(tools ? "provider.model.override.supported" : "provider.model.override.unsupported"),
      family: metadata.family,
    }

    return Object.entries(fields).filter(([, value]) => value)
  })

  return (
    <Show when={properties().length}>
      <dl class="col-span-full mt-1 flex min-w-0 flex-wrap gap-x-4 gap-y-2 ps-6 text-12-regular">
        <For each={properties()}>
          {([field, value]) => (
            <div class="flex min-w-0 flex-wrap gap-x-1">
              <dt class="text-text-base">{language.t("provider.model.override." + field)}</dt>
              <dd class="text-text-strong tabular-nums [overflow-wrap:anywhere]">
                <bdi>{value}</bdi>
              </dd>
            </div>
          )}
        </For>
      </dl>
    </Show>
  )
}
