import type { CompositionPlan, SessionTaskOperationRequest } from "@omnixa/client/promise"
import { ProductMode } from "@omnixa/schema/product-mode"
import { SessionMessage } from "@omnixa/schema/session-message"
import { SessionInbox } from "@omnixa/schema/session-inbox"
import { SessionTask } from "@omnixa/schema/session-task"
import { Model } from "@omnixa/schema/model"
import { Button } from "@omnixa/ui/button"
import { Collapsible } from "@omnixa/ui/collapsible"
import { Checkbox } from "@omnixa/ui/checkbox"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@omnixa/ui/dialog"
import { Select } from "@omnixa/ui/select"
import { TextField } from "@omnixa/ui/text-field"
import { errorMessage } from "@omnixa/util/error"
import { Array, Record, Schema } from "effect"
import { For, Show, createMemo, onCleanup } from "solid-js"
import { unwrap } from "solid-js/store"
import { createLatest, useExtension, type MountedSession, type SessionScreen, type SessionTargetRef } from "../sdk"
import type definition from "./index"

class CoordinationDraft extends Schema.Class<CoordinationDraft>("SessionManagement.CoordinationDraft")({
  targetKind: Schema.Literals(["new_root", "existing_root"]),
  mode: ProductMode.ID,
  workerSessionID: Schema.String,
  directory: Schema.String,
  agent: Schema.String,
  model: Schema.optional(Schema.toEncoded(Model.DirectSelection)),
  title: Schema.String,
  profilePath: Schema.String,
  prompt: Schema.String,
  delivery: SessionInbox.Delivery,
  resume: Schema.Boolean,
  replacesOperationID: Schema.optional(Schema.toEncoded(SessionTask.OperationID)),
  request: Schema.optional(Schema.toEncoded(SessionTask.OperationRequest)),
  acknowledged: Schema.optional(Schema.toEncoded(SessionTask.OperationID)),
}) {}

/** Opens the dispatch dialog for `target`, optionally replacing an unfinished operation or following up a Task. */
export type DispatchInput = {
  target: SessionTargetRef
  replace?: { operationID: string; request: SessionTaskOperationRequest }
  followup?: { taskID: string; workerSessionID: string }
}

type CoordinationProps = {
  session: MountedSession
  target: SessionTargetRef
  screen: SessionScreen
  active: boolean
  pendingAgent?: (serverID: string, sessionID: string) => string | undefined
  replace?: DispatchInput["replace"]
  followup?: DispatchInput["followup"]
  onDispatched?: () => void
  openSession: (input: {
    source: MountedSession
    target: SessionTargetRef
    interaction: "interactive" | "readonly"
  }) => void
}

type State = {
  token: symbol | undefined
  pendingOwner: (() => boolean) | undefined
  pending: boolean
  previewing: boolean
  error: string
  plan: CompositionPlan | undefined
  planOwner: (() => boolean) | undefined
}

/** The dispatch form inside its dialog; the default export so the renderer can load it lazily. */
export default function DispatchDialog(props: CoordinationProps) {
  const ctx = useExtension<typeof definition>()

  return (
    <Dialog>
      <DialogHeader>
        <DialogTitleGroup title={ctx.t("session.coordination.title")} />
      </DialogHeader>
      <DialogBody>
        <div data-component="meta-agent-panel" data-slot="meta-dispatch-dialog-body">
          <MetaCoordination {...props} />
        </div>
      </DialogBody>
    </Dialog>
  )
}

function MetaCoordination(props: CoordinationProps) {
  const ctx = useExtension<typeof definition>()
  // A replacement edits its own draft, seeded from the replaced request, so the target's unsent draft survives.
  const key = props.replace ? `coordination.replace.${props.replace.operationID}` : `coordination.${props.target.key}`

  const stored = ctx.storage.store(key, {
    schema: Schema.Struct(CoordinationDraft.fields),
    initial: props.replace ? replacementDraft(props.replace) : emptyDraft,
  })

  const [state, write] = ctx.storage.memory<State>(key, {
    initial: {
      token: undefined,
      pendingOwner: undefined,
      pending: false,
      previewing: false,
      error: "",
      plan: undefined,
      planOwner: undefined,
    },
  })

  let live = true
  onCleanup(() => {
    live = false
  })

  const draft = () => stored.value
  const identity = () => props.target.server.data.session.identity.get(props.target.id)
  const pendingAgent = () => props.pendingAgent?.(props.target.server.id, props.target.id)

  const available = () =>
    props.active &&
    (!pendingAgent() || pendingAgent() === identity()?.agent) &&
    identity()?.coordination?.available === true

  const pending = () => state.pendingOwner?.() === true && state.pending
  const previewing = () => state.planOwner?.() === true && state.previewing
  const busy = () => pending() || previewing()
  const taskID = () => props.followup?.taskID ?? props.replace?.request.taskID
  const workerSessionID = () => props.followup?.workerSessionID || draft()?.workerSessionID || ""
  const targetKind = () => (props.followup ? "existing_root" : draft()?.targetKind)

  const owner = createMemo(
    () =>
      available() && props.target.server.connected && draft() && props.target.location
        ? {
            target: props.target,
            client: props.target.server.client,
            data: props.target.server.data,
            attempt: props.target.server.attempt,
            directory: draft()?.directory.trim() || props.target.location.directory,
            workspaceID: props.target.location.workspaceID,
            sourceLocation: JSON.stringify(props.target.location),
            mode: draft()?.mode ?? "coding",
            kind: targetKind(),
          }
        : undefined,
    undefined,
    {
      equals: (previous, next) =>
        previous?.target.key === next?.target.key &&
        previous?.client === next?.client &&
        previous?.attempt === next?.attempt &&
        previous?.directory === next?.directory &&
        previous?.workspaceID === next?.workspaceID &&
        previous?.sourceLocation === next?.sourceLocation &&
        previous?.mode === next?.mode &&
        previous?.kind === next?.kind,
    },
  )

  const choices = createLatest(owner, async (value, signal) => {
    const [agents, models, profiles] = await Promise.all([
      value.client.agent.list({ location: { directory: value.directory } }, { signal }),
      value.kind === "new_root"
        ? value.client.model.list({ location: { directory: value.directory } }, { signal })
        : undefined,
      value.kind === "new_root" && value.mode === "custom"
        ? value.client["custom-profile"].list({ directory: value.directory, workspace: value.workspaceID }, { signal })
        : undefined,
    ])

    if (signal.aborted || ctx.signal.aborted) return

    return {
      owner: value,
      agents: agents.data.filter(
        (agent) =>
          !agent.hidden &&
          agent.mode !== "subagent" &&
          (!agent.ordinaryModes || agent.ordinaryModes.includes(value.mode)),
      ),
      profiles: profiles?.assets ?? [],
      models: models?.data.filter((model) => model.enabled) ?? [],
    }
  })

  const agents = () => {
    const value = choices.latest

    return value && unwrap(value.owner) === owner() ? value.agents : []
  }

  const profiles = () => {
    const value = choices.latest

    return value && unwrap(value.owner) === owner() ? value.profiles : []
  }

  const modelOptions = createMemo(() => {
    const value = choices.latest

    return [
      { id: "", providerID: "", name: ctx.t("common.default"), variants: [] },
      ...(value && unwrap(value.owner) === owner() ? value.models : []),
    ]
  })

  const selectedModel = () =>
    modelOptions().find(
      (model) => model.id === (draft()?.model?.id ?? "") && model.providerID === (draft()?.model?.providerID ?? ""),
    )

  const variants = createMemo(() => [
    { id: "", name: ctx.t("common.default") },
    ...(selectedModel()?.variants.map((variant) => ({ id: variant.id, name: variant.id })) ?? []),
  ])

  const selectedProfile = () => profiles().find((profile) => profile.relativePath === draft()?.profilePath)

  const plan = () => (state.planOwner?.() === true && !state.previewing ? state.plan : undefined)

  const roots = () =>
    props.target.server.data.session.list().filter((session) => !session.parentID && session.id !== props.target.id)

  const operations = () => props.target.server.data.session.task.operation.list(props.target.id) ?? []
  const request = () => draft()?.request

  const acknowledgement = () => {
    const saved = request()

    return saved ? props.target.server.data.session.task.operation.get(props.target.id, saved.operationID) : undefined
  }

  async function preview() {
    const value = owner()
    const profile = selectedProfile()

    if (!value || !profile || busy() || request()) return

    const path = profile.relativePath
    const revision = profile.revision

    const current = () =>
      !ctx.signal.aborted &&
      live &&
      owner() === value &&
      draft()?.profilePath === path &&
      selectedProfile()?.revision === revision

    write((draft) => {
      draft.previewing = true
      draft.planOwner = current
      draft.error = ""
    })

    try {
      const plan = await value.client["custom-composition"].plan(
        {
          directory: value.directory,
          workspace: value.workspaceID,
          payload: { source: "profile", profilePath: path, profileRevision: revision },
        },
        { signal: ctx.signal },
      )

      if (!current()) return

      write((draft) => {
        draft.plan = plan
      })
    } catch (error) {
      if (!current()) return

      write((draft) => {
        draft.error = errorMessage(error, ctx.t("session.tasks.error.unknown"))
      })
    } finally {
      if (state.planOwner === current)
        write((draft) => {
          draft.previewing = false
        })
    }
  }

  async function dispatch() {
    const value = owner()
    const input = draft()
    const source = props.session
    const selectedPlan = plan() ? structuredClone(unwrap(plan())) : undefined
    const kind = targetKind()
    const workerID = workerSessionID()
    const boundTaskID = taskID()

    if (!value || !input || busy() || !available()) return

    const edited = structuredClone(unwrap(input))

    const token = Symbol()

    const current = () =>
      !ctx.signal.aborted &&
      ctx.servers.get(value.target.server.id)?.client === value.client &&
      ctx.servers.get(value.target.server.id)?.attempt === value.attempt &&
      props.target.key === value.target.key &&
      JSON.stringify(props.target.location) === value.sourceLocation

    write((draft) => {
      draft.token = token
      draft.pendingOwner = current
      draft.pending = true
      draft.error = ""
    })

    try {
      if (boundTaskID && !edited.request) {
        value.data.session.task.invalidate(value.target.id)
        await value.data.session.task.sync(value.target.id)

        if (!current()) return
      }

      const task = boundTaskID
        ? value.data.session.task.list(value.target.id)?.find((task) => task.id === boundTaskID)
        : undefined

      const request =
        edited.request ??
        Schema.encodeSync(SessionTask.OperationRequest)(
          Schema.decodeUnknownSync(Schema.fromJsonString(SessionTask.OperationRequest))(
            JSON.stringify({
              operationID: SessionTask.OperationID.create(),
              inputID: SessionMessage.ID.create(),
              replacesOperationID: edited.replacesOperationID,
              taskID: boundTaskID,
              expectedRevision: task?.revision,
              target:
                kind === "existing_root"
                  ? { type: "existing_root", sessionID: workerID }
                  : {
                      type: "new_root",
                      mode: edited.mode,
                      agent: edited.mode === "custom" ? undefined : edited.agent || undefined,
                      model: edited.model,
                      title: edited.title.trim() || undefined,
                      location: { directory: value.directory, workspaceID: value.workspaceID },
                      composition: edited.mode === "custom" ? selectedPlan?.input : undefined,
                      expectedPlanDigest: edited.mode === "custom" ? selectedPlan?.digest : undefined,
                    },
              description: edited.title.trim() || undefined,
              prompt: edited.prompt,
              delivery: edited.delivery,
              resume: edited.resume,
            }),
          ),
        )

      const composition = request.target.type === "new_root" ? request.target.composition : undefined

      const payload = {
        ...request,
        files: request.files ? [...request.files] : undefined,
        acceptance: request.acceptance
          ? Array.map(request.acceptance, (rule) =>
              rule.kind === "verifier"
                ? {
                    ...rule,
                    files: Array.map(rule.files, (file) => file),
                    packages: Array.map(rule.packages, (pkg) => ({ ...pkg })),
                  }
                : rule,
            )
          : undefined,
        target:
          request.target.type === "new_root"
            ? {
                ...request.target,
                composition:
                  composition?.source === "temporary"
                    ? {
                        ...composition,
                        agents: [...composition.agents],
                        requestedCapabilities: [...composition.requestedCapabilities],
                        bindings: Record.map(composition.bindings, (binding) => ({
                          ...binding,
                          prompts: [...binding.prompts],
                          skills: [...binding.skills],
                          commands: binding.commands ? [...binding.commands] : undefined,
                        })),
                      }
                    : composition,
              }
            : request.target,
      } satisfies SessionTaskOperationRequest

      if (!edited.request) {
        stored.update((draft) => {
          draft.request = payload
          draft.acknowledged = undefined
        })

        if (!current()) return
      }

      const operation = await value.data.session.task.operation.dispatch({
        sessionID: value.target.id,
        request: payload,
      })

      if (!current() || state.token !== token) return

      stored.update((draft) => {
        draft.acknowledged = operation.operationID
      })

      if (!current() || !live || !props.active || state.token !== token) return

      props.onDispatched?.()
      ctx.sessions.openTask({
        source,
        target: {
          server: value.target.server,
          sourceSessionID: value.target.id,
          operationID: operation.operationID,
        },
      })
    } catch (error) {
      if (!current() || state.token !== token) return

      write((draft) => {
        draft.error = errorMessage(error, ctx.t("session.tasks.error.unknown"))
      })
    } finally {
      if (state.token === token)
        write((draft) => {
          draft.pending = false
          draft.token = undefined
        })
    }
  }

  const targetTitle = () => {
    const title = props.target.server.data.session.get(props.target.id)?.title

    return title !== props.target.id ? title : undefined
  }

  function inspect(operationID: string) {
    ctx.sessions.openTask({
      source: props.session,
      target: { server: props.target.server, sourceSessionID: props.target.id, operationID },
    })
  }

  return (
    <section aria-label={ctx.t("session.coordination.title")}>
      <h4>{ctx.t("session.coordination.title")}</h4>
      <div data-slot="task-metadata">
        <Show when={targetTitle()}>{(title) => <span>{title()}</span>}</Show>
        <code>{props.target.id}</code>
        <span>{props.target.server.name}</span>
      </div>
      <Show when={draft()?.replacesOperationID}>
        {(replacedID) => (
          <p data-slot="task-progress" role="status">
            {ctx.t("session.coordination.replacing", { id: replacedID() })}
          </p>
        )}
      </Show>
      <Show when={available() && draft()}>
        <form
          data-slot="meta-coordination-form"
          onSubmit={(event) => {
            event.preventDefault()
            void dispatch()
          }}
        >
          <Show when={!request()}>
            <Select
              aria-label={ctx.t("session.coordination.targetKind")}
              options={["new_root", "existing_root"] as const}
              current={targetKind()}
              value={(value) => value}
              label={(value) => ctx.t(`session.coordination.target.${value}`)}
              disabled={busy() || !!props.followup}
              onSelect={(value) => {
                if (value)
                  stored.update((draft) => {
                    draft.targetKind = value
                  })
              }}
            />
            <Show when={targetKind() === "existing_root"}>
              <Select
                aria-label={ctx.t("session.coordination.existing")}
                options={roots()}
                current={roots().find((session) => session.id === workerSessionID())}
                value={(session) => session.id}
                label={(session) => `${session.title ?? session.id} · ${session.id}`}
                disabled={busy()}
                onSelect={(session) => {
                  if (session)
                    stored.update((draft) => {
                      draft.workerSessionID = session.id
                    })
                }}
              />
              <TextField
                label={ctx.t("session.coordination.sessionID")}
                value={workerSessionID()}
                disabled={busy()}
                required
                onChange={(id) =>
                  stored.update((draft) => {
                    draft.workerSessionID = id.trim()
                  })
                }
              />
            </Show>
            <Show when={targetKind() === "new_root"}>
              <Select
                aria-label={ctx.t("session.coordination.mode")}
                options={[...ProductMode.ID.literals]}
                current={draft()?.mode}
                value={(mode) => mode}
                label={(mode) => ctx.t(`session.coordination.mode.${mode}`)}
                disabled={busy()}
                onSelect={(mode) => {
                  if (mode)
                    stored.update((draft) => {
                      draft.mode = mode
                    })
                }}
              />
              <Show when={draft()?.mode === "custom"}>
                <Select
                  aria-label={ctx.t("session.coordination.profile")}
                  options={profiles()}
                  current={selectedProfile()}
                  value={(profile) => profile.relativePath}
                  label={(profile) => profile.name}
                  disabled={busy() || choices.loading}
                  onSelect={(profile) => {
                    if (profile)
                      stored.update((draft) => {
                        draft.profilePath = profile.relativePath
                      })
                  }}
                />
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  disabled={busy() || !selectedProfile()}
                  onClick={() => void preview()}
                >
                  {ctx.t("session.coordination.previewProfile")}
                </Button>
                <Show when={plan()}>
                  {(plan) => (
                    <>
                      <p role="status">
                        {ctx.t(
                          plan().valid ? "session.coordination.profileReady" : "session.coordination.profileInvalid",
                        )}
                      </p>
                      <For each={plan().diagnostics}>{(diagnostic) => <p role="status">{diagnostic.message}</p>}</For>
                    </>
                  )}
                </Show>
              </Show>
            </Show>
            <TextField
              label={ctx.t("session.coordination.description")}
              value={draft()?.title ?? ""}
              disabled={busy()}
              onChange={(title) =>
                stored.update((draft) => {
                  draft.title = title
                })
              }
            />
            <TextField
              label={ctx.t("session.coordination.prompt")}
              value={draft()?.prompt ?? ""}
              multiline
              required
              disabled={busy()}
              onChange={(prompt) =>
                stored.update((draft) => {
                  draft.prompt = prompt
                })
              }
            />
            <Collapsible variant="ghost" data-slot="meta-coordination-advanced">
              <Collapsible.Trigger type="button">
                <Collapsible.Arrow />
                <span>{ctx.t("session.coordination.advancedOptions")}</span>
              </Collapsible.Trigger>
              <Collapsible.Content class="min-w-0 pb-2">
                <div data-slot="meta-coordination-advanced-fields">
                  <Show when={targetKind() === "new_root"}>
                    <TextField
                      label={ctx.t("session.coordination.directory")}
                      value={draft()?.directory ?? ""}
                      placeholder={props.target.location?.directory}
                      disabled={busy()}
                      onChange={(directory) =>
                        stored.update((draft) => {
                          draft.directory = directory
                        })
                      }
                    />
                    <Select
                      aria-label={ctx.t("session.coordination.model")}
                      options={modelOptions()}
                      current={selectedModel()}
                      value={(model) => JSON.stringify([model.providerID, model.id])}
                      label={(model) => model.name}
                      disabled={busy() || choices.loading}
                      onSelect={(model) => {
                        if (model)
                          stored.update((draft) => {
                            draft.model = model.id ? { id: model.id, providerID: model.providerID } : undefined
                          })
                      }}
                    />
                    <Show when={selectedModel()?.variants.length}>
                      <Select
                        aria-label={ctx.t("session.coordination.variant")}
                        options={variants()}
                        current={variants().find((variant) => variant.id === (draft()?.model?.variant ?? ""))}
                        value={(variant) => variant.id}
                        label={(variant) => variant.name}
                        disabled={busy()}
                        onSelect={(variant) => {
                          if (variant)
                            stored.update((draft) => {
                              if (draft.model) draft.model.variant = variant.id || undefined
                            })
                        }}
                      />
                    </Show>
                    <Show when={draft()?.mode !== "custom"}>
                      <Select
                        aria-label={ctx.t("session.coordination.agent")}
                        options={[{ id: "", name: ctx.t("common.default") }, ...agents()]}
                        current={[{ id: "", name: ctx.t("common.default") }, ...agents()].find(
                          (agent) => agent.id === draft()?.agent,
                        )}
                        value={(agent) => agent.id}
                        label={(agent) => agent.name}
                        disabled={busy() || choices.loading}
                        onSelect={(agent) => {
                          if (agent)
                            stored.update((draft) => {
                              draft.agent = agent.id
                            })
                        }}
                      />
                    </Show>
                  </Show>
                  <Select
                    aria-label={ctx.t("session.coordination.delivery")}
                    options={["queue", "steer"] as const}
                    current={draft()?.delivery}
                    value={(delivery) => delivery}
                    label={(delivery) => ctx.t(`session.operation.delivery.${delivery}`)}
                    disabled={busy()}
                    onSelect={(delivery) => {
                      if (delivery)
                        stored.update((draft) => {
                          draft.delivery = delivery
                        })
                    }}
                  />
                  <Checkbox
                    checked={draft()?.resume}
                    disabled={busy()}
                    onChange={(resume) =>
                      stored.update((draft) => {
                        draft.resume = resume
                      })
                    }
                  >
                    {ctx.t("session.coordination.resume")}
                  </Checkbox>
                </div>
              </Collapsible.Content>
            </Collapsible>
          </Show>
          <Show when={request()}>
            {(saved) => (
              <Collapsible variant="ghost" data-slot="meta-request" defaultOpen>
                <Collapsible.Trigger type="button">
                  <Collapsible.Arrow />
                  <span>{ctx.t("session.coordination.savedRequest")}</span>
                </Collapsible.Trigger>
                <Collapsible.Content class="min-w-0 pb-2">
                  <div data-slot="task-metadata">
                    <code>{saved().operationID}</code>
                    <code>{saved().taskID}</code>
                    <span>{ctx.t(`session.operation.delivery.${saved().delivery}`)}</span>
                  </div>
                  <pre>{saved().prompt}</pre>
                </Collapsible.Content>
              </Collapsible>
            )}
          </Show>
          <Show when={!draft()?.acknowledged}>
            <Button
              type="submit"
              size="small"
              variant="neutral"
              aria-busy={pending()}
              disabled={
                busy() ||
                !owner() ||
                (!request() &&
                  (!draft()?.prompt.trim() ||
                    (targetKind() === "existing_root" && !workerSessionID()) ||
                    (targetKind() === "new_root" && draft()?.mode === "custom" && !plan()?.valid)))
              }
            >
              {ctx.t(
                pending()
                  ? "session.coordination.dispatching"
                  : request()
                    ? "session.coordination.retry"
                    : "session.coordination.send",
              )}
            </Button>
          </Show>
          <Show when={request()}>
            {(saved) => (
              <div data-slot="task-form-actions">
                <Button type="button" size="small" variant="ghost" onClick={() => inspect(saved().operationID)}>
                  {ctx.t("session.coordination.inspect")}
                </Button>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  disabled={busy()}
                  onClick={() =>
                    stored.update((draft) => {
                      draft.request = undefined
                      draft.acknowledged = undefined
                      draft.prompt = ""
                    })
                  }
                >
                  {ctx.t("session.coordination.newRequest")}
                </Button>
              </div>
            )}
          </Show>
          <Show when={acknowledgement()}>
            {(operation) => <p role="status">{ctx.t(`session.operation.phase.${operation().phase}`)}</p>}
          </Show>
          <Show when={state.error || choices.error}>
            <p role="alert">{state.error || errorMessage(choices.error, ctx.t("session.tasks.error.unknown"))}</p>
          </Show>
        </form>
      </Show>
      <Show when={!available()}>
        <p data-slot="task-progress" role="status">
          {ctx.t("session.coordination.historyOnly")}
        </p>
      </Show>
      <h4>{ctx.t("session.taskDetails.operations")}</h4>
      <ul data-slot="task-list">
        <For each={operations()} fallback={<p data-slot="task-empty">{ctx.t("session.taskDetails.noOperations")}</p>}>
          {(operation) => (
            <li data-slot="task-row">
              <div data-slot="task-row-content">
                <p>{operation.request.description ?? operation.request.prompt}</p>
                <div data-slot="task-metadata">
                  <span>{ctx.t(`session.operation.phase.${operation.phase}`)}</span>
                  <span>
                    {operation.source.type === "user_coordination" ? operation.selection.agent : operation.source.agent}
                  </span>
                  <code>{operation.operationID}</code>
                </div>
              </div>
              <Button type="button" size="small" variant="ghost" onClick={() => inspect(operation.operationID)}>
                {ctx.t("session.coordination.inspect")}
              </Button>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}

const emptyDraft = {
  targetKind: "new_root",
  mode: "coding",
  workerSessionID: "",
  directory: "",
  agent: "",
  title: "",
  profilePath: "",
  prompt: "",
  delivery: "queue",
  resume: true,
} as const

function replacementDraft(replace: NonNullable<DispatchInput["replace"]>) {
  const target = replace.request.target
  const created = target.type === "new_root" ? target : undefined

  return {
    ...emptyDraft,
    targetKind: target.type,
    mode: created?.mode ?? "coding",
    workerSessionID: target.type === "existing_root" ? target.sessionID : "",
    directory: created?.location?.directory ?? "",
    agent: created?.agent ?? "",
    model: created?.model && "id" in created.model ? created.model : undefined,
    title: replace.request.description ?? "",
    prompt: replace.request.prompt,
    delivery: replace.request.delivery,
    resume: replace.request.resume,
    replacesOperationID: replace.operationID,
  }
}
