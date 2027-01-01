import { AppIcon } from "@omnixa/ui/app-icon"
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
      <Match when={props.sourceID === "agy"}>
        <AppIcon id="antigravity" width={size()} height={size()} class="shrink-0" />
      </Match>
      <Match when={props.sourceID === "opencode"}>
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          width={size()}
          height={size()}
          class={`shrink-0 ${props.class ?? ""}`}
          fill="currentColor"
        >
          <path fill-rule="evenodd" d="M1 1h14v14H1zM4 4v8h8V4z" />
          <path opacity=".45" d="M4 8h8v4H4z" />
        </svg>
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
