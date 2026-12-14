import { createMemo, ErrorBoundary, For, mapArray, onMount, Show, untrack, type JSX, type ParentProps } from "solid-js"
import { Portal } from "solid-js/web"
import { MarkdownProvider, useMarkdown } from "@omnixa/session-ui/context/markdown"
import { DataProvider, useData } from "@omnixa/session-ui/context"
import {
  ExtensionContext,
  Slot,
  Style,
  ToolRenderer,
  WorkspaceView,
  type MountedSession,
  type SlotMap,
} from "@omnixa/gui-extensions/sdk"
import type { ToolProps } from "@omnixa/session-ui/tool-renderer"
import { useExtensionHost } from "./host"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection } from "@/runtime/server/registry"

/**
 * Renders one extension contribution with its context and error isolation: a contribution that throws records the
 * error and renders nothing, and the rest of the window keeps working. Timeline response actions read supplied
 * facts; the session header slot is per timeline.
 */
export function Contribution(props: { extension: string; children: () => JSX.Element }) {
  const host = useExtensionHost()

  return (
    <Show when={host.context(props.extension)} keyed>
      {(context) => (
        <ErrorBoundary
          fallback={(error) => {
            onMount(() => host.fail(props.extension, error, "render"))

            return null
          }}
        >
          {/* Untracked: a contribution renders once; its own reactivity updates it in place. */}
          <ExtensionContext.Provider value={context}>{untrack(props.children)}</ExtensionContext.Provider>
        </ErrorBoundary>
      )}
    </Show>
  )
}

function isSlotAt<At extends keyof SlotMap>(slot: Slot, at: At): slot is Extract<Slot, { at: At }> {
  return slot.at === at
}

export function ExtensionSlot<At extends keyof SlotMap>(props: {
  at: At
  input: SlotMap[At]
  filter?: (slot: Extract<Slot, { at: At }>) => boolean
}) {
  const host = useExtensionHost()

  const items = createMemo(() =>
    host
      .items(Slot)
      .filter((item) => {
        if (!isSlotAt(item.value, props.at)) return false

        if (!props.filter) return true

        return props.filter(item.value)
      })
      .toSorted((a, b) => (a.value.order ?? 0) - (b.value.order ?? 0)),
  )

  return (
    <For each={items()}>
      {(item) => (
        <Contribution extension={item.extension}>
          {() =>
            // SAFETY: items are filtered to `at === props.at`, and a slot's render takes that slot's input.
            (item.value.render as (input: SlotMap[At]) => JSX.Element)(props.input)
          }
        </Contribution>
      )}
    </For>
  )
}

export function ExtensionStyles() {
  const host = useExtensionHost()

  return (
    <Portal mount={document.head}>
      <For each={host.items(Style)}>{(item) => <style data-extension={item.extension}>{item.value}</style>}</For>
    </Portal>
  )
}

/** Window-local presentation lifetime; no process-global registration changes when a window disables a renderer. */
export function useToolRenderers() {
  const host = useExtensionHost()

  const renderers = mapArray(
    () => host.items(ToolRenderer),
    (item) => {
      const render = item.value.render

      return {
        tool: item.value.tool,
        render: render
          ? (props: ToolProps) => <Contribution extension={item.extension}>{() => render(props)}</Contribution>
          : undefined,
      }
    },
  )

  return (name: string) => {
    if (name !== "read" && name !== "patch") return undefined
    const renderer = renderers().findLast((item) => item.tool === name)

    return renderer ? renderer.render : null
  }
}

/** Selection stays with the window host; content and its target stay with the original domain owner. */
export function useWorkspaceView(kind: WorkspaceView["kind"]) {
  const host = useExtensionHost()
  const selected = createMemo(() => host.items(WorkspaceView).findLast((item) => item.value.kind === kind))

  return {
    available: () => !!selected(),
    identity: () => selected()?.key,
    Content: (props: { children: () => JSX.Element }) => (
      <Show when={selected()} keyed>
        {(item) => (
          <Contribution extension={item.extension}>{() => item.value.render({ content: props.children })}</Contribution>
        )}
      </Show>
    ),
  }
}

/** Routes local markdown links in the session to extension LinkHandler contributions, keeping image loading. */
export function ExtensionLinks(props: ParentProps<{ session: MountedSession }>) {
  const host = useExtensionHost()
  const markdown = useMarkdown()
  const data = useData()
  const global = useGlobal()
  const toolRenderer = useToolRenderers()

  return (
    <DataProvider
      data={data.store}
      directory={data.directory}
      sessionID={data.sessionID}
      toolMotion={data.toolMotion}
      toolRenderer={toolRenderer}
      shellRunning={data.shellRunning}
      shellOutput={data.shellOutput}
      onSessionHref={data.sessionHref}
      onExecutionDetails={data.executionDetails}
      onOpenTask={(reference) => {
        host.links.open({
          href: "",
          session: props.session,
          task: {
            server: props.session.server,
            sourceSessionID: reference.sourceSessionID,
            operationID: reference.operationID,
          },
        })
      }}
      onCommunication={(reference) =>
        props.session.server.data.session.communication.get(reference.sessionID, reference.communicationID)
      }
      onOpenCommunication={(reference) => {
        host.links.open({
          href: "",
          session: props.session,
          communication: {
            server: props.session.server,
            sessionID: reference.sessionID,
            communicationID: reference.communicationID,
          },
        })
      }}
      onOpenSessionReference={(reference) => {
        host.links.open({ href: "", session: props.session, reference })
      }}
      onSessionReferenceState={(reference) => {
        const connection = global.servers.list().find((server) => ServerConnection.key(server) === reference.serverID)

        if (!connection) return { title: reference.title, status: "disconnected" }
        // Reading an existing controller never connects a referenced server just to paint its label.
        const cached = global.serverCtx(ServerConnection.key(connection))
        const session = cached?.data.session.get(reference.sessionID)
        const title = session?.title ?? reference.title

        if (cached?.data.session.deleted(reference.sessionID)) return { title, status: "missing" }

        if (cached && cached.sdk.connection.status() !== "connected") return { title, status: "disconnected" }

        return { title, status: session ? "available" : "unknown" }
      }}
      onNavigateToSession={(sessionID) => {
        if (host.links.open({ href: data.sessionHref?.(sessionID) ?? "", session: props.session, sessionID })) return

        data.navigateToSession?.(sessionID)
      }}
    >
      <MarkdownProvider
        readImage={markdown?.readImage}
        sessionTitle={(id) => props.session.server.data.session.get(id)?.title}
        openLocalFile={(href) => void host.links.open({ href, session: props.session })}
        // Untracked: markdown calls this inside its render effect, which must not follow the routed session.
        localFileExists={(href) => untrack(() => host.links.exists({ href, session: props.session }))}
      >
        {props.children}
      </MarkdownProvider>
    </DataProvider>
  )
}
