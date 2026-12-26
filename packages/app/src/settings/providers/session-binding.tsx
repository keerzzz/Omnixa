import type {
  ConnectionInfo,
  ModelInfo,
  ModelSelection,
  ModelSourceConnectionRef,
  SessionInfo,
} from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { useDialog } from "@omnixa/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "@omnixa/ui/dialog"
import { Select } from "@omnixa/ui/select"
import { batch, createEffect, onCleanup, Show } from "solid-js"
import { createStore, unwrap } from "solid-js/store"
import { createDraftComposerState } from "@/composer/state"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useData, useServer } from "@/runtime/server/current"
import { formatServerError } from "@/runtime/server/errors"
import { useTabs, type DraftTab } from "@/shell/tabs/tabs"
import { sessionHref } from "@/shell/routes/session"
import { useSettingsSurface } from "@/settings/surface"
import { connectionOptions, connectionRefKey } from "@/providers/models/key"
import { resolveModelVariant } from "@/providers/models/variant"

export function SessionProviderConnection(props: { providerID: string; connections: readonly ConnectionInfo[] }) {
  const surface = useSettingsSurface()
  const tabs = useTabs()
  const server = useServer()
  const data = useData()
  const dialog = useDialog()
  const language = useLanguage()
  const session = () => {
    const value = surface.route()
    return value.type === "session" && value.server === server.key ? data.session.get(value.sessionId) : undefined
  }
  const draft = () => {
    const value = surface.route()
    return value.type === "draft"
      ? tabs.store.find(
          (tab): tab is DraftTab => tab.type === "draft" && tab.draftID === value.draftID && tab.server === server.key,
        )
      : undefined
  }
  const binding = () => session()?.modelBindings?.[props.providerID] ?? draft()?.modelBindings?.[props.providerID]
  const connectionName = (ref: ModelSourceConnectionRef | undefined) => {
    if (!ref) return language.t("settings.providers.binding.unbound")
    return (
      connectionOptions(props.connections).find((option) => option.key === connectionRefKey(ref))?.label ??
      language.t("settings.providers.binding.unavailable")
    )
  }
  const current = () => {
    const value = session()
    if (!value || data.session.status(value.id) !== "running") return undefined
    const messages = data.session.message.list(value.id)
    return messages
      .slice(messages.findLastIndex((message) => message.type === "idle") + 1)
      .flatMap((message) => (message.type === "assistant" ? (message.attempts ?? []) : []))
      .at(-1)
  }
  const owner = () => {
    const value = session()
    return value?.parentID ?? (value?.controller?.kind === "child" ? value.controller.rootSessionID : undefined)
  }
  const ordinary = () => {
    const value = session()
    if (value) return !value.controller && !value.executionSource && (!value.model || "providerID" in value.model)
    const target = draft()
    const model = target && tabs.state(target, "prompt", () => createDraftComposerState(target.draftID)).model.current()
    return !model || "modelID" in model
  }

  return (
    <Show when={session() || draft()}>
      <div class="flex min-w-0 flex-col gap-1 text-12-regular text-text-weak">
        <span>{language.t("settings.providers.binding.future", { connection: connectionName(binding()) })}</span>
        <Show when={session() && data.session.status(session()!.id) === "running"}>
          <span>
            {language.t("settings.providers.binding.current", {
              connection:
                current()?.model.providerID === props.providerID
                  ? (current()?.connectionAlias ?? language.t("ui.modelAttempts.notObserved"))
                  : language.t("ui.modelAttempts.notObserved"),
            })}
          </span>
        </Show>
        <Show
          when={owner()}
          fallback={
            <Show when={ordinary()}>
              <Button
                size="small"
                variant="ghost-muted"
                onClick={() => {
                  const targetSession = session()
                  const targetDraft = draft()
                  if (!targetSession && !targetDraft) return
                  const target: BindingTarget = targetSession
                    ? { type: "session", session: structuredClone(unwrap(targetSession)) }
                    : { type: "draft", draft: structuredClone(unwrap(targetDraft!)) }
                  const connections = structuredClone(unwrap(props.connections))
                  void dialog.show(() => (
                    <BindingDialog providerID={props.providerID} connections={connections} target={target} />
                  ))
                }}
              >
                {language.t("settings.providers.binding.use")}
              </Button>
            </Show>
          }
        >
          {(sessionID) => (
            <a href={sessionHref(server.key, sessionID())} class="text-text-base underline">
              {language.t("session.child.backToParent")}
            </a>
          )}
        </Show>
      </div>
    </Show>
  )
}

type BindingTarget = { type: "session"; session: SessionInfo } | { type: "draft"; draft: DraftTab }

function BindingDialog(props: { providerID: string; connections: readonly ConnectionInfo[]; target: BindingTarget }) {
  const dialog = useDialog()
  const language = useLanguage()
  const sdk = useServerSDK()
  const data = useData()
  const tabs = useTabs()
  const api = sdk.api
  const target = props.target
  const directory = target.type === "session" ? target.session.location.directory : target.draft.directory
  const location = target.type === "session" ? target.session.location : (target.draft.location ?? { directory })
  const draftComposer =
    target.type === "draft"
      ? tabs.state(target.draft, "prompt", () => createDraftComposerState(target.draft.draftID))
      : undefined
  const lifetime = { active: true, generation: 0 }
  onCleanup(() => {
    lifetime.active = false
  })
  const [state, setState] = createStore<{
    connection?: ModelSourceConnectionRef
    models: ModelInfo[]
    modelID?: string
    variant?: string
    original?: ModelSelection
    ready: boolean
    loading: boolean
    saving: boolean
    error?: string
    apply: "future" | "current"
  }>({
    models: [],
    original: target.type === "session" ? target.session.model : undefined,
    variant:
      target.type === "session" && target.session.model && "variant" in target.session.model
        ? target.session.model.variant
        : undefined,
    ready: target.type === "session",
    loading: false,
    saving: false,
    apply: "future",
  })
  const originalID = () =>
    state.original && "providerID" in state.original && state.original.providerID === props.providerID
      ? state.original.id
      : undefined
  // Freeze the observed work anchor together with the confirmation. The server checks it again on commit.
  const messages = target.type === "session" ? data.session.message.list(target.session.id) : []
  const latestAttempt = messages
    .slice(messages.findLastIndex((message) => message.type === "idle") + 1)
    .flatMap((message) => (message.type === "assistant" ? (message.attempts ?? []) : []))
    .at(-1)
  const anchorInputID = latestAttempt?.resultAnchorInputID
  const canApplyCurrent = () =>
    target.type === "session" &&
    data.session.status(target.session.id) === "running" &&
    originalID() !== undefined &&
    anchorInputID !== undefined
  const options = () => connectionOptions(props.connections)
  const key = (ref: ModelSourceConnectionRef | undefined) => ref && connectionRefKey(ref)
  const originalConnection =
    target.type === "session"
      ? target.session.modelBindings?.[props.providerID]
      : target.draft.modelBindings?.[props.providerID]
  const originalConnectionName =
    options().find((option) => option.key === key(originalConnection))?.label ??
    language.t(originalConnection ? "settings.providers.binding.unavailable" : "settings.providers.binding.unbound")
  const selected = () => state.models.find((model) => model.id === state.modelID)
  const variantOptions = () => ["", ...(selected()?.variants.map((variant) => variant.id) ?? [])]
  const selectedVariant = () =>
    resolveModelVariant({
      variants: selected()?.variants.map((variant) => variant.id) ?? [],
      selected: state.variant,
      configured: undefined,
    })
  const validVariant = () =>
    originalID() === undefined ||
    !selectedVariant() ||
    selected()?.variants.some((variant) => variant.id === selectedVariant())
  const ready = () =>
    Boolean(
      state.connection &&
        state.ready &&
        !state.loading &&
        !state.saving &&
        (!state.original || "providerID" in state.original) &&
        (originalID() === undefined || state.modelID) &&
        validVariant() &&
        (state.apply !== "current" || canApplyCurrent()),
    )
  if (draftComposer)
    void Promise.resolve(draftComposer.ready.promise).then(() => {
      if (!lifetime.active) return
      const model = draftComposer.model.current()
      setState({
        ready: true,
        original:
          model && "modelID" in model
            ? { providerID: model.providerID, id: model.modelID, variant: model.variant ?? undefined }
            : model,
        variant: model && "modelID" in model ? (model.variant ?? undefined) : undefined,
      })
    })
  createEffect(() => {
    const connection = state.connection
    const generation = ++lifetime.generation
    if (!connection || !state.ready) return
    setState({ loading: true, error: undefined, models: [], modelID: undefined })
    void (async () => {
      data.location.model.catalog.invalidate(props.providerID, connection, location)
      await data.location.model.catalog.sync(props.providerID, connection, location)
      if (!lifetime.active || generation !== lifetime.generation || sdk.api !== api) return
      const models = (data.location.model.catalog.get(props.providerID, connection, location) ?? []).filter(
        (model) => model.enabled && model.status !== "deprecated",
      )
      setState({ models, modelID: models.some((model) => model.id === originalID()) ? originalID() : undefined })
    })()
      .catch((error) => {
        if (lifetime.active && generation === lifetime.generation && sdk.api === api)
          setState("error", formatServerError(error, language.t))
      })
      .finally(() => {
        if (lifetime.active && generation === lifetime.generation && sdk.api === api) setState("loading", false)
      })
  })
  const save = async () => {
    if (!ready() || sdk.api !== api) return
    const connection = state.connection!
    const model = selected()
    const variant = state.variant
    const apply = state.apply
    const before = state.original
    const changedModel =
      model && (model.id !== originalID() || variant !== (before && "variant" in before ? before.variant : undefined))
        ? model
        : undefined
    setState({ saving: true, error: undefined })
    try {
      if (target.type === "draft") {
        const draft = tabs.store.find(
          (tab) => tab.type === "draft" && tab.draftID === target.draft.draftID && tab.server === target.draft.server,
        )
        const model = draftComposer?.model.current()
        const selection =
          model && "modelID" in model
            ? { providerID: model.providerID, id: model.modelID, variant: model.variant ?? undefined }
            : model
        if (
          !draft ||
          draft.type !== "draft" ||
          JSON.stringify(draft.modelBindings) !== JSON.stringify(target.draft.modelBindings) ||
          JSON.stringify(selection) !== JSON.stringify(before) ||
          JSON.stringify(draft.location) !== JSON.stringify(target.draft.location) ||
          draft.directory !== target.draft.directory
        )
          throw new Error(language.t("settings.providers.binding.changed"))
        const updated = batch(() => {
          const result = tabs.updateDraft(draft.draftID, {
            modelBindings: { ...draft.modelBindings, [props.providerID]: connection },
          })
          if (changedModel)
            draftComposer?.model.set({ providerID: props.providerID, modelID: changedModel.id, variant })
          return result
        })
        await updated
        await Promise.all([draftComposer?.flush(), tabs.flush()])
      }
      if (target.type === "session") {
        if ((apply === "current" || changedModel) && model) {
          await api.session.switchModel({
            sessionID: target.session.id,
            model: { providerID: props.providerID, id: model.id, connection, variant },
            apply,
            selectionRevision: target.session.selectionRevision,
            sourceRevision: model.sourceRevision,
            ...(apply === "current" ? { anchorInputID } : {}),
          })
        } else {
          await api.session.bindConnection({
            sessionID: target.session.id,
            providerID: props.providerID,
            connection,
            selectionRevision: target.session.selectionRevision,
          })
        }
        if (!lifetime.active || sdk.api !== api) return
        data.session.invalidate(target.session.id)
        await data.session.sync(target.session.id)
      }
      if (lifetime.active && sdk.api === api) dialog.close()
    } catch (error) {
      if (lifetime.active && sdk.api === api) {
        setState("error", formatServerError(error, language.t))
        if (target.type === "session") {
          data.session.invalidate(target.session.id)
          void data.session.sync(target.session.id).catch(() => undefined)
        }
      }
    } finally {
      if (lifetime.active) setState("saving", false)
    }
  }
  return (
    <Dialog size="normal" preventBackdropDismiss>
      <DialogHeader>
        <DialogTitle>{language.t("settings.providers.binding.use")}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <div class="flex flex-col gap-4 px-5 pb-5">
          <p class="text-13-regular text-text-base">
            {language.t("settings.providers.binding.target", {
              session: target.type === "session" ? (target.session.title ?? target.session.id) : target.draft.draftID,
              directory,
            })}
          </p>
          <p class="text-13-regular text-text-weak">
            {language.t("settings.providers.binding.future", { connection: originalConnectionName })}
          </p>
          <p class="text-13-regular text-text-weak">{language.t("settings.providers.binding.effect")}</p>
          <Select
            options={options()}
            current={options().find((option) => option.key === key(state.connection))}
            value={(option) => option.key}
            label={(option) => option.label}
            aria-label={language.t("provider.custom.section.connection")}
            placeholder={language.t("provider.custom.section.connection")}
            disabled={state.saving || !state.ready}
            onSelect={(option) => {
              if (option) setState("connection", option.connection)
            }}
          />
          <Show when={state.loading}>
            <p role="status">{language.t("common.loading")}</p>
          </Show>
          <Show when={state.connection && !state.loading && originalID() !== undefined}>
            <Show when={!state.models.some((model) => model.id === originalID())}>
              <p role="status" class="text-13-regular text-text-base">
                {language.t("settings.providers.binding.chooseModel")}
              </p>
            </Show>
            <Select
              options={state.models}
              current={selected()}
              value={(model) => model.id}
              label={(model) => model.name}
              aria-label={language.t("settings.providers.binding.model")}
              placeholder={language.t("settings.providers.binding.model")}
              disabled={state.saving}
              onSelect={(model) => {
                if (model) setState("modelID", model.id)
              }}
            />
            <Show when={state.modelID && (!validVariant() || variantOptions().length > 1)}>
              <Show when={!validVariant()}>
                <p role="alert">{language.t("settings.providers.binding.chooseVariant")}</p>
              </Show>
              <Select
                options={variantOptions()}
                current={validVariant() ? (selectedVariant() ?? "") : undefined}
                value={(variant) => variant}
                label={(variant) => variant || language.t("provider.model.override.auto")}
                aria-label={language.t("settings.providers.binding.variant")}
                placeholder={language.t("settings.providers.binding.variant")}
                disabled={state.saving}
                onSelect={(variant) => {
                  if (variant !== undefined) setState("variant", variant || undefined)
                }}
              />
            </Show>
          </Show>
          <Show when={canApplyCurrent()}>
            <Select
              options={["future", "current"] as const}
              current={state.apply}
              value={(apply) => apply}
              label={(apply) =>
                language.t(
                  apply === "future"
                    ? "settings.providers.binding.apply.future"
                    : "settings.providers.binding.apply.current",
                )
              }
              aria-label={language.t("settings.providers.binding.apply")}
              disabled={state.saving}
              onSelect={(apply) => {
                if (apply) setState("apply", apply)
              }}
            />
          </Show>
          <Show when={state.error}>
            <p role="alert" class="text-13-regular text-text-base">
              {state.error}
            </p>
          </Show>
          <div class="flex justify-end gap-2">
            <Button variant="ghost" disabled={state.saving} onClick={() => dialog.close()}>
              {language.t("common.cancel")}
            </Button>
            <Button disabled={!ready()} onClick={() => void save()}>
              {language.t("ui.common.confirm")}
            </Button>
          </div>
        </div>
      </DialogBody>
    </Dialog>
  )
}
