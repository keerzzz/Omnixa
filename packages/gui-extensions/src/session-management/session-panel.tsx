import type { SessionCommunicationSendInput } from "@omnixa/client/promise"
import { SessionCommunication } from "@omnixa/schema/session-communication"
import { Button } from "@omnixa/ui/button"
import { Collapsible } from "@omnixa/ui/collapsible"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { TextField } from "@omnixa/ui/text-field"
import { errorMessage } from "@omnixa/util/error"
import { For, Show, createMemo, createSignal, onCleanup } from "solid-js"
import { createLatest, useExtension, type MountedSession, type SessionScreen, type SessionTargetRef } from "../sdk"
import type definition from "./index"
import { isChildSession } from "./panel-drafts"

export function SessionPanel(props: {
  session: MountedSession
  screen: SessionScreen
  active: boolean
  ready: boolean
  workInspector?: boolean
  onBack?: () => void
  binding:
    | { readonly serverID: string; readonly sessionID: string; readonly interaction: "interactive" | "readonly" }
    | undefined
  onSelectTarget: (target: { readonly serverID: string; readonly sessionID: string }) => void
  openSession: (input: {
    source: MountedSession
    target: SessionTargetRef
    interaction: "interactive" | "readonly"
  }) => void
}) {
  const ctx = useExtension<typeof definition>()

  const target = createMemo(() => {
    const binding = props.binding
    const server = binding ? ctx.servers.get(binding.serverID) : undefined

    return binding && server ? ctx.sessions.target({ server, sessionID: binding.sessionID }) : undefined
  })

  const child = () => {
    const value = target()

    return isChildSession(value?.server.data.session.get(value.id))
  }

  const choices = createMemo(() => {
    if (!props.ready) return []

    return (ctx.stores.views(props.session).value?.targets ?? []).filter((binding) => {
      const info = ctx.servers.get(binding.serverID)?.data.session.get(binding.sessionID)

      return isChildSession(info) === child()
    })
  })

  const childSource = createMemo(
    () => {
      const value = target()

      if (!props.active || !child() || !value?.server.connected) return

      return { server: value.server, client: value.server.client, attempt: value.server.attempt, id: value.id }
    },
    undefined,
    {
      equals: (previous, next) =>
        previous?.client === next?.client && previous?.attempt === next?.attempt && previous?.id === next?.id,
    },
  )

  createLatest(childSource, async (value, signal) => {
    await value.server.data.session.readback(value.id, { children: true })

    if (signal.aborted || ctx.signal.aborted) return
  })

  const status = createMemo(() => {
    const value = target()

    if (!value?.server.connected) return "disconnected"

    if (
      (value.server.data.session.permission.list(value.id)?.length ?? 0) ||
      (value.server.data.session.form.list(value.id)?.length ?? 0)
    )
      return "waiting"

    const runtime = value.server.data.session.status(value.id) ?? "idle"

    if (runtime !== "idle") return runtime

    const outcome = value.server.data.session.get(value.id)?.outcome

    if (outcome === "succeeded") return "completed"
    if (outcome === "failed") return "failed"
    if (outcome === "interrupted") return "interrupted"

    return "idle"
  })

  return (
    <section data-component="session-content-panel" aria-label={ctx.t("session.content.title")}>
      <Show when={props.ready} fallback={<p data-slot="session-content-status">{ctx.t("session.content.loading")}</p>}>
        <Show
          when={props.binding}
          fallback={
            <div data-slot="session-content-picker">
              <h3>{ctx.t("session.content.choose")}</h3>
              <For each={choices()}>
                {(choice) => (
                  <article
                    data-slot="session-content-choice"
                    aria-label={ctx.t("session.content.session", { id: choice.sessionID })}
                  >
                    <div data-slot="session-content-identity">
                      <h4>
                        {ctx.servers.get(choice.serverID)?.data.session.get(choice.sessionID)?.title ??
                          choice.sessionID}
                      </h4>
                      <div data-slot="session-content-metadata">
                        <code>{choice.sessionID}</code>
                        <code>{choice.serverID}</code>
                        <span>{ctx.t(`session.content.${choice.interaction}`)}</span>
                      </div>
                    </div>
                    <Button type="button" size="small" variant="ghost" onClick={() => props.onSelectTarget(choice)}>
                      {ctx.t("session.content.select")}
                    </Button>
                  </article>
                )}
              </For>
            </div>
          }
        >
          {(binding) => (
            <>
              <Collapsible variant="ghost" data-slot="session-content-heading">
                <Show when={child() && props.onBack}>
                  <IconButton
                    type="button"
                    size="small"
                    variant="ghost-muted"
                    aria-label={ctx.t(
                      props.workInspector ? "session.content.backToCollaborations" : "session.content.backToSubagents",
                    )}
                    title={ctx.t(
                      props.workInspector ? "session.content.backToCollaborations" : "session.content.backToSubagents",
                    )}
                    icon={<Icon name="outline-arrow-left" size="small" />}
                    onClick={() => props.onBack?.()}
                  />
                </Show>
                <div data-slot="session-content-identity">
                  <h3>
                    {target()?.server.data.session.get(binding().sessionID)?.title ?? ctx.t("session.content.loading")}
                  </h3>
                </div>
                <div data-slot="session-content-metadata">
                  <div data-slot="session-content-summary">
                    <div data-slot="session-content-status-line" data-state={status()} role="status">
                      <Icon
                        name={
                          status() === "completed"
                            ? "circle-check"
                            : status() === "failed"
                              ? "circle-x"
                              : status() === "interrupted"
                                ? "circle-ban-sign"
                                : status() === "running"
                                  ? "refresh"
                                  : status() === "idle"
                                    ? "dash"
                                    : "circle-exclamation"
                        }
                        size="small"
                      />
                      <span>{ctx.t(`session.collaboration.status.${status()}`)}</span>
                    </div>
                    <Show when={!child()}>
                      <span>{ctx.t(`session.content.${binding().interaction}`)}</span>
                    </Show>
                    <Collapsible.Trigger type="button">
                      {ctx.t("session.collaboration.details")}
                      <Collapsible.Arrow />
                    </Collapsible.Trigger>
                    <Show when={target()}>
                      {(session) => (
                        <IconButton
                          type="button"
                          size="small"
                          variant="ghost-muted"
                          aria-label={ctx.t("session.collaboration.openSession")}
                          title={ctx.t("session.collaboration.openSession")}
                          icon={<Icon name="outline-square-arrow" size="small" />}
                          onClick={() =>
                            ctx.sessions.open({
                              source: props.session,
                              server: session().server,
                              sessionID: session().id,
                            })
                          }
                        />
                      )}
                    </Show>
                  </div>
                  <Collapsible.Content>
                    <code>{binding().sessionID}</code>
                    <span>{target()?.server.name ?? binding().serverID}</span>
                    <code>{binding().serverID}</code>
                  </Collapsible.Content>
                </div>
              </Collapsible>
              <div data-slot="session-content-body">
                <Show
                  when={target()}
                  fallback={
                    <p data-slot="session-content-status" role="status">
                      {ctx.t("session.content.serverUnavailable", { server: binding().serverID })}
                    </p>
                  }
                >
                  {(session) =>
                    ctx.sessions.content({
                      get source() {
                        return props.session
                      },
                      get screen() {
                        return props.screen
                      },
                      get target() {
                        return session()
                      },
                      get active() {
                        return props.active
                      },
                      get interaction() {
                        return binding().interaction
                      },
                      onNavigateToSession: (sessionID) =>
                        props.openSession({
                          source: props.session,
                          target: ctx.sessions.target({ server: session().server, sessionID }),
                          interaction: "readonly",
                        }),
                    })
                  }
                </Show>
              </div>
              <Show
                when={props.workInspector && child() && target()?.server.id === props.session.server.id && target()}
                keyed
              >
                {(session) => <WorkGuidance source={props.session} target={session} active={props.active} />}
              </Show>
            </>
          )}
        </Show>
      </Show>
    </section>
  )
}

function WorkGuidance(props: { source: MountedSession; target: SessionTargetRef; active: boolean }) {
  const ctx = useExtension<typeof definition>()
  const [text, setText] = createSignal("")
  const [pending, setPending] = createSignal(false)
  const [status, setStatus] = createSignal<{ error: boolean; message: string }>()
  let request: SessionCommunicationSendInput["payload"] | undefined
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const ready = () => props.active && props.source.server.connected && !!props.source.location && !pending()

  async function send(delivery: "steer" | "queue") {
    const source = props.source
    const server = source.server
    const location = source.location
    const targetID = props.target.id
    const body = text().trim()
    if (!ready() || !location || !body) return
    const client = server.client
    const attempt = server.attempt
    const current = () => !disposed && !ctx.signal.aborted && server.client === client && server.attempt === attempt

    if (request?.delivery !== delivery)
      request = {
        id: SessionCommunication.ID.create(),
        targetSessionID: targetID,
        content: { type: "text", text: body },
        delivery,
      }

    setPending(true)
    setStatus(undefined)
    try {
      const receipt = await server.data.session.communication.send(
        {
          sessionID: source.id,
          directory: location.directory,
          workspace: location.workspaceID,
          payload: request,
        },
        { signal: ctx.signal },
      )
      if (!current()) return

      request = undefined
      setText("")
      setStatus({ error: false, message: ctx.t(`session.communication.state.${receipt.state}`) })
    } catch (error) {
      if (!current()) return
      setStatus({ error: true, message: errorMessage(error, ctx.t("common.requestFailed")) })
    } finally {
      if (!disposed) setPending(false)
    }
  }

  return (
    <div data-slot="work-guidance">
      <TextField
        label={ctx.t("session.content.guidance")}
        multiline
        rows={2}
        value={text()}
        disabled={!ready()}
        onChange={(value) => {
          request = undefined
          setText(value)
          setStatus(undefined)
        }}
      />
      <div data-slot="work-guidance-actions">
        <Button
          type="button"
          size="small"
          variant="ghost"
          disabled={!ready() || !text().trim()}
          onClick={() => void send("queue")}
        >
          {ctx.t("session.content.guidance.queue")}
        </Button>
        <Button type="button" size="small" disabled={!ready() || !text().trim()} onClick={() => void send("steer")}>
          {ctx.t("session.content.guidance.steer")}
        </Button>
      </div>
      <Show when={status()}>{(value) => <p role={value().error ? "alert" : "status"}>{value().message}</p>}</Show>
    </div>
  )
}

export default SessionPanel
