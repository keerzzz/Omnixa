import { Icon } from "@omnixa/ui/icon"
import { iconNames, type IconName } from "@omnixa/ui/icons/provider"
import { Mark } from "@omnixa/ui/logo"
import { ProviderIcon } from "@omnixa/ui/provider-icon"
import { Match, Switch } from "solid-js"

function resolveProviderIcon(sourceID: string | undefined): IconName | undefined {
  if (!sourceID) return undefined
  if (sourceID === "claude-code") return "anthropic"
  if (sourceID === "codex") return "openai"
  return iconNames.find((name) => name === sourceID)
}

export function ExecutionSourceIcon(props: { sourceID?: string; size?: number; class?: string }) {
  const size = () => props.size ?? 16
  const providerIcon = () => resolveProviderIcon(props.sourceID)

  return (
    <Switch>
      <Match when={!props.sourceID || props.sourceID === "builtin"}>
        <span
          class={`inline-flex shrink-0 items-center justify-center ${props.class ?? ""}`}
          style={{ width: `${size()}px`, height: `${size()}px` }}
        >
          <Mark class="h-full w-full" />
        </span>
      </Match>
      <Match when={providerIcon()} keyed>
        {(id) => <ProviderIcon id={id} width={size()} height={size()} class={`shrink-0 ${props.class ?? ""}`} />}
      </Match>
      <Match when={true}>
        <Icon name="cube" size="small" class={`shrink-0 ${props.class ?? ""}`} />
      </Match>
    </Switch>
  )
}
