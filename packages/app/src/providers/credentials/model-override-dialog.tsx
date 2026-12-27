import type {
  LocationRef,
  ModelSourceConnectionRef,
  ProviderDefinitionInfo,
  ProviderDefinitionSaveInput,
  ProviderDefinitionTargetRevision,
} from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { useDialog } from "@omnixa/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "@omnixa/ui/dialog"
import { TextField } from "@omnixa/ui/text-field"
import { createEffect, on, onCleanup, Show, untrack } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { showToast } from "@/shell/notifications/toast"
import { connectionDefinition, connectionPatch } from "./definition"
import { type ProviderProtocol, protocolFromPackage } from "./form"
import {
  buildSingleModelOverridePatch,
  createModelOverrideDraft,
  emptyModelOverrideDraft,
  type ModelOverrideFieldErrors,
  modelOverridesFromDefinition,
  type PriceTierError,
} from "./model-override"
import { ModelOverrideFields, useModelFieldDismiss } from "./model-override-fields"

type ModelOverrideDialogProps = {
  readonly mode: "persisted"
  readonly providerID: string
  readonly modelID: string
  readonly modelName: string
  readonly runtimePackage?: string
  readonly targetPath?: string
  readonly directory?: string
  readonly defaultLocation?: boolean
  readonly connection?: ModelSourceConnectionRef
  readonly onSaved?: () => void
}

export function ModelOverrideDialog(props: ModelOverrideDialogProps) {
  const dialog = useDialog()
  const dismiss = useModelFieldDismiss()
  const language = useLanguage()
  const data = useData()
  const sdk = useServerSDK()
  const definitions = data.location.provider.definition
  const discovery = data.location.provider.discovery
  const lifetime = { active: true, readGeneration: 0, writeGeneration: 0 }
  const connection = props.connection
  const authored = () => state.source && connectionDefinition(state.source, connection)
  const adoption = (info: ProviderDefinitionInfo | undefined) =>
    info && connectionDefinition(info, connection).definition.adoption
  const connectionLabel = () => {
    if (!connection) return undefined
    const found = state.source?.connections.find((item) =>
      item.type === "credential" && connection.type === "credential"
        ? item.id === connection.id
        : item.type === "env" && connection.type === "env" && item.name === connection.name,
    )

    return found?.type === "credential" ? found.label : connection.type === "env" ? connection.name : connection.id
  }

  const scope: { location?: LocationRef } = {
    location: !props.defaultLocation && props.directory ? { directory: props.directory } : undefined,
  }

  const [state, setState] = createStore<{
    loading: boolean
    saving: boolean
    initialized: boolean
    confirmed: boolean
    error?: string
    conflict: boolean
    source?: ProviderDefinitionInfo
    target?: ProviderDefinitionTargetRevision
    request?: ProviderDefinitionSaveInput
    fieldErrors: ModelOverrideFieldErrors
    priceErrors: PriceTierError[]
  }>({
    loading: true,
    saving: false,
    initialized: false,
    confirmed: false,
    conflict: false,
    fieldErrors: {},
    priceErrors: [],
  })

  const [draft, setDraft] = createStore(emptyModelOverrideDraft())
  createEffect(
    on(
      () => JSON.stringify(draft),
      () => setState({ fieldErrors: {}, priceErrors: [] }),
      { defer: true },
    ),
  )

  onCleanup(() => {
    lifetime.active = false
  })

  const currentRead = (api: typeof sdk.api, generation: number) =>
    lifetime.active && sdk.api === api && lifetime.readGeneration === generation

  const currentWrite = (api: typeof sdk.api, generation: number) =>
    lifetime.active && sdk.api === api && lifetime.writeGeneration === generation

  const syncAfterSave = async (providerID: string, isCurrent: () => boolean) => {
    definitions.invalidate(scope.location)
    data.location.provider.invalidate(scope.location)
    data.location.model.invalidate(scope.location)
    discovery.invalidate(providerID, connection, scope.location)
    if (connection) data.location.model.catalog.invalidate(providerID, connection, scope.location)
    await Promise.all([
      definitions.sync(scope.location),
      data.location.provider.sync(scope.location),
      data.location.model.sync(scope.location),
    ])
    if (!isCurrent()) return
    props.onSaved?.()
    dialog.close()
    showToast({
      variant: "success",
      icon: "circle-check",
      title: language.t("provider.model.override.saved"),
    })
  }

  const protocol = (): ProviderProtocol | undefined => {
    const source = authored()
    return protocolFromPackage(
      source?.definition.models?.[props.modelID]?.package ?? source?.definition.package ?? props.runtimePackage,
    )
  }

  const loadPersisted = async (api = sdk.api, options?: { reloadBase?: boolean }) => {
    const generation = ++lifetime.readGeneration
    setState({ loading: true, error: undefined })
    try {
      if (!scope.location) {
        await data.location.syncInfo()
        if (!currentRead(api, generation)) return
        scope.location = data.location.default()
      }
      if (state.confirmed) {
        ++lifetime.writeGeneration
        await syncAfterSave(props.providerID, () => currentRead(api, generation))
        return
      }
      definitions.invalidate(scope.location)
      await definitions.sync(scope.location)
      if (!currentRead(api, generation)) return
      const list = definitions.list(scope.location)
      if (!list) throw new Error(language.t("provider.custom.error.read"))
      const info = list.definitions.find(
        (entry) =>
          entry.providerID === props.providerID && (!props.targetPath || entry.target?.path === props.targetPath),
      )
      const target = list.targets.find((item) => item.path === (props.targetPath ?? info?.target?.path))
      if (
        state.request &&
        info &&
        adoption(info)?.submissionID === state.request.submissionID &&
        adoption(info)?.phase === "ready"
      ) {
        ++lifetime.writeGeneration
        setState({ source: info, target, request: undefined, confirmed: true, conflict: false })
        await syncAfterSave(info.providerID, () => currentRead(api, generation))
        return
      }
      // Keep the CAS editing baseline aligned with the active draft; only update source/target
      // on initial load or an explicit reload after conflict so concurrent edits are never overwritten.
      if (!state.initialized || options?.reloadBase) {
        const modelDef = info && connectionDefinition(info, connection).definition.models?.[props.modelID]
        setState({ source: info, target, initialized: true, conflict: false })
        const effectiveProtocol = protocolFromPackage(
          modelDef?.package ?? info?.definition.package ?? props.runtimePackage,
        )
        setDraft(
          reconcile(
            createModelOverrideDraft(modelDef?.name ?? "", modelOverridesFromDefinition(modelDef, effectiveProtocol)),
          ),
        )
      }
      void discovery.sync(props.providerID, connection, scope.location).catch(() => undefined)
    } catch (error) {
      if (!currentRead(api, generation)) return
      setState("error", error instanceof Error ? error.message : String(error))
    } finally {
      if (currentRead(api, generation)) setState({ loading: false, saving: false })
    }
  }

  createEffect(() => {
    const api = sdk.api
    if (sdk.connection.status() !== "connected") return
    untrack(() => void loadPersisted(api))
  })

  const managed = () =>
    discovery.get(props.providerID, connection, scope.location)?.managed.find((item) => item.ref.id === props.modelID)
  const busy = () => state.loading || state.saving
  const disabled = () => busy() || state.request !== undefined || state.confirmed

  const restoreAuto = () => {
    setDraft(reconcile(emptyModelOverrideDraft()))
    setState({ fieldErrors: {}, priceErrors: [], error: undefined })
  }

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()
    if (busy()) return
    const api = sdk.api
    const generation = ++lifetime.writeGeneration

    if (state.confirmed) {
      setState({ saving: true, error: undefined })
      try {
        await syncAfterSave(props.providerID, () => currentWrite(api, generation))
      } catch (error) {
        if (!currentWrite(api, generation)) return
        setState("error", error instanceof Error ? error.message : String(error))
      } finally {
        if (currentWrite(api, generation)) setState("saving", false)
      }
      return
    }

    const buildRequest = (): ProviderDefinitionSaveInput | undefined => {
      if (state.request) return state.request
      const info = state.source
      const target = state.target
      if (!info || !target?.writable) return undefined
      const built = buildSingleModelOverridePatch({
        info: connectionDefinition(info, connection),
        modelID: props.modelID,
        draft,
        protocol: protocol(),
        t: language.t,
      })
      setState({ fieldErrors: built.fieldErrors, priceErrors: built.priceErrors, error: undefined, conflict: false })
      if (!built.patch) return undefined
      return {
        providerID: info.providerID,
        submissionID: crypto.randomUUID(),
        target: { scope: target.scope, path: target.path },
        expectedDigest: target.digest,
        patch: connection ? {} : built.patch,
        ...(connection
          ? {
              connection,
              connectionPatch: connectionPatch(info, connection, built.patch, "preserve"),
            }
          : {}),
        credential: { type: "keep" },
      }
    }

    const request = buildRequest()
    if (!request) return

    setState({ saving: true, request, error: undefined, conflict: false })
    try {
      const response = await api.provider.definition.save({
        ...request,
        location: scope.location,
      })
      if (!currentWrite(api, generation)) return
      if (response.data.info && response.data.definition.status !== "conflict") {
        setState("source", response.data.info)
      }
      if (response.data.definition.status === "conflict") {
        setState({
          request: undefined,
          conflict: true,
          error: response.data.definition.message ?? language.t("provider.model.override.conflict"),
        })
        return
      }
      if (response.data.definition.status === "failed") {
        setState({
          request: undefined,
          error: response.data.definition.message ?? language.t("provider.custom.status.failed"),
        })
        return
      }
      if (adoption(response.data.info) && adoption(response.data.info)?.phase !== "ready") {
        setState("error", response.data.catalog.message ?? language.t("provider.custom.resume"))
        return
      }
      setState({ request: undefined, confirmed: true })
      await syncAfterSave(request.providerID, () => currentWrite(api, generation))
    } catch (error) {
      if (!currentWrite(api, generation)) return
      setState("error", error instanceof Error ? error.message : String(error))
    } finally {
      if (currentWrite(api, generation)) setState("saving", false)
    }
  }

  return (
    <Dialog size="large" preventBackdropDismiss>
      <DialogHeader closeLabel={language.t("common.close")}>
        <DialogTitle>{language.t("provider.model.edit", { model: props.modelName })}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <div class="flex max-h-[68vh] flex-col gap-5 overflow-y-auto px-2.5 pb-3">
          <form onSubmit={(event) => void submit(event)} class="flex flex-col gap-5 px-2.5 pb-4">
            <Show when={state.error || state.conflict}>
              <div
                role="alert"
                class="flex flex-col gap-2 rounded-md border border-v2-border-border-base p-3 text-13-regular text-text-base"
              >
                <span>{state.error ?? language.t("provider.model.override.conflict")}</span>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  class="self-start"
                  onClick={() => void loadPersisted(sdk.api, { reloadBase: state.conflict })}
                  disabled={state.loading || state.saving}
                >
                  {language.t(
                    state.conflict
                      ? "provider.model.override.conflict.reload"
                      : state.request
                        ? "provider.custom.readback"
                        : "common.retry",
                  )}
                </Button>
              </div>
            </Show>
            <Show when={!state.error && !state.confirmed && state.request && !state.saving}>
              <div
                role="status"
                class="flex flex-col gap-2 rounded-md border border-v2-border-border-base p-3 text-13-regular text-text-base"
              >
                <span>{language.t("provider.custom.resume")}</span>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  class="self-start"
                  onClick={() => void loadPersisted()}
                  disabled={state.loading || state.saving}
                >
                  {language.t("provider.custom.readback")}
                </Button>
              </div>
            </Show>
            <Show when={state.confirmed}>
              <p role="status" class="text-13-regular text-text-base">
                {language.t("provider.custom.readback.saved")}
              </p>
            </Show>

            <div class="flex items-center justify-between gap-3 border-b border-border-weak-base pb-3">
              <div class="flex min-w-0 flex-col gap-0.5">
                <span class="text-13-medium text-text-strong break-all">{props.modelID}</span>
                <Show when={connectionLabel()}>
                  {(label) => (
                    <span class="text-12-regular text-text-weak">
                      {language.t("provider.model.connection", { connection: label() })}
                    </span>
                  )}
                </Show>
                <Show when={state.target}>
                  {(target) => (
                    <span class="text-12-regular text-text-weak break-all">
                      {language.t("provider.custom.scope." + target().scope)} · {target().path}
                    </span>
                  )}
                </Show>
              </div>
              <Button type="button" size="small" variant="ghost" onClick={restoreAuto} disabled={disabled()}>
                {language.t("provider.model.restoreAuto")}
              </Button>
            </div>

            <TextField
              label={language.t("provider.custom.models.name.label")}
              value={draft.name}
              placeholder={language.t("provider.model.override.auto")}
              description={managed()?.origins.name && language.t("provider.model.origin." + managed()?.origins.name)}
              onChange={(value) => setDraft("name", value)}
              disabled={disabled()}
            />
            <ModelOverrideFields
              dismiss={dismiss}
              draft={draft}
              original={authored()?.definition.models?.[props.modelID]}
              protocol={protocol()}
              metadata={managed()?.metadata}
              origins={managed()?.origins}
              disabled={disabled()}
              fieldErrors={state.fieldErrors}
              priceErrors={state.priceErrors}
            />

            <div class="flex flex-wrap items-center gap-2 border-t border-border-weak-base pt-4">
              <Button
                type="submit"
                size="large"
                variant="contrast"
                disabled={busy() || (!state.request && !state.confirmed && !state.target?.writable)}
              >
                {language.t(
                  state.saving
                    ? "common.saving"
                    : state.confirmed
                      ? "provider.discovery.refresh"
                      : state.request
                        ? "provider.custom.continue"
                        : "common.save",
                )}
              </Button>
              <Button type="button" variant="ghost" onClick={() => dialog.close()}>
                {language.t("common.cancel")}
              </Button>
            </div>
          </form>
        </div>
      </DialogBody>
    </Dialog>
  )
}
