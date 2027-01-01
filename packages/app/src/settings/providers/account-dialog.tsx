import type { LocationRef, ModelSourceConnectionRef, ProviderDefinitionInfo } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { useDialog, useDialogLayer } from "@omnixa/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "@omnixa/ui/dialog"
import { Field } from "@omnixa/ui/field"
import { TextInput } from "@omnixa/ui/text-input"
import { For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { connectionRefKey } from "@/providers/models/key"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { formatServerError } from "@/runtime/server/errors"
import { listAllSessions } from "@/session/list"
import type { ProviderAccount } from "./accounts"

export function AccountDialog(props: {
  provider: string
  item: ProviderDefinitionInfo
  account: ProviderAccount
  active: boolean
  location?: LocationRef
  edit?: () => void
  save: (action: "disable" | "enable" | "detach") => Promise<void>
  refresh: () => Promise<void>
}) {
  const dialog = useDialog()
  const layer = useDialogLayer()
  const language = useLanguage()
  const sdk = useServerSDK()
  const api = sdk.api
  const data = useData()
  const account = props.account
  const item = props.item
  const local = item.definition.connections?.[connectionRefKey(account)]
  const empty = local?.modelsMode === "explicit" && !Object.keys(local.models ?? {}).length

  const writable =
    item.target?.writable &&
    [local?.adoption, item.definition.adoption].every((status) => !status || status.phase === "ready")

  const [state, set] = createStore<{
    label: string
    busy: boolean
    confirm?: "detach" | "delete"
    references?: string[]
    error?: string
  }>({ label: account.label, busy: false })

  const lifetime = { active: true }
  onCleanup(() => {
    lifetime.active = false
  })
  const current = () => lifetime.active && api === sdk.api
  const close = () => dialog.close(layer?.id)
  layer?.setBeforeDismiss(() => !state.busy)

  async function inspect(action: "detach" | "delete") {
    set({ confirm: action, error: undefined })
    const groups = data.location.model.group.definition
    const same = (ref?: ModelSourceConnectionRef) => ref?.type === "credential" && ref.id === account.id
    const affected = (id: string) => id === item.providerID || action === "delete"

    try {
      groups.invalidate(props.location)
      const [sessions] = await Promise.all([listAllSessions(api.session, {}), groups.sync(props.location)])

      if (!current()) return
      const read = groups.list(props.location)
      const selected = read?.defaultSelection
      const delegated = data.location.provider.definition.list(props.location)?.delegatedModel

      const uses = (id: string, ref: ModelSourceConnectionRef | undefined) =>
        affected(id) && (ref ? same(ref) : props.active && id === item.providerID)

      const names =
        read?.definitions.filter((group) =>
          group.definition.members.some((member) =>
            member.connections
              ? member.connections.some((entry) => uses(member.providerID, entry.ref))
              : uses(member.providerID, undefined),
          ),
        ) ?? []

      const model =
        selected &&
        ("providerID" in selected
          ? uses(selected.providerID, selected.connection)
            ? selected.providerID + "/" + selected.id
            : undefined
          : names.find((group) => group.groupID === selected.groupID)?.definition.name)

      const references = [
        ...(props.active ? [language.t("settings.providers.account.default", { provider: props.provider })] : []),
        ...(model ? [language.t("settings.providers.account.modelDefault", { model })] : []),
        ...names.map((group) =>
          language.t("settings.providers.account.groupReference", { group: group.definition.name || group.groupID }),
        ),
        ...(delegated && affected(delegated.providerID) && delegated.credentialID === account.id
          ? [
              language.t("settings.providers.account.delegate", {
                model: delegated.providerID + "/" + delegated.modelID,
              }),
            ]
          : []),
        ...sessions
          .filter(
            (session) =>
              Object.entries(session.modelBindings ?? {}).some(([id, ref]) => affected(id) && same(ref)) ||
              (session.model &&
                "providerID" in session.model &&
                affected(session.model.providerID) &&
                same(session.model.connection)),
          )
          .map((session) =>
            language.t("settings.providers.account.sessionReference", { session: session.title || session.id }),
          ),
      ]

      set("references", references)
    } catch (error) {
      if (current()) set("error", formatServerError(error, language.t))
    }
  }

  async function submit(action: "rename" | "enable" | "disable" | "detach" | "delete") {
    if (!current() || state.busy) return
    set({ busy: true, error: undefined })

    try {
      if (action === "rename" || action === "delete") {
        if (action === "rename") await api.credential.update({ credentialID: account.id, label: state.label.trim() })

        if (action === "delete") await api.credential.remove({ credentialID: account.id })

        if (current()) await props.refresh()
      } else await props.save(action)

      if (current()) close()
    } catch (error) {
      if (current()) set("error", formatServerError(error, language.t))
    } finally {
      if (current()) set("busy", false)
    }
  }

  return (
    <Dialog size="normal" preventBackdropDismiss>
      <DialogHeader>
        <DialogTitle>
          {props.provider} · {account.label}
        </DialogTitle>
      </DialogHeader>
      <DialogBody>
        <div class="flex min-w-0 flex-col gap-4 px-5 pb-5 text-13-regular text-text-base">
          <Show when={item.target?.path}>
            {(path) => <p class="text-12-regular text-text-weak break-all">{path()}</p>}
          </Show>
          <Show
            when={!state.confirm}
            fallback={
              <>
                <p>
                  {state.confirm === "delete"
                    ? language.t("settings.providers.account.confirmDelete", { account: account.label })
                    : language.t("settings.providers.account.confirmDetach", { provider: props.provider })}
                </p>
                <p>{language.t("settings.providers.account.history")}</p>
                <Show when={!state.references && !state.error}>
                  <p role="status">{language.t("common.loading")}</p>
                </Show>
                <Show when={state.references?.length}>
                  <p>{language.t("settings.providers.account.references")}</p>
                  <ul class="max-h-48 overflow-y-auto break-words">
                    <For each={state.references}>{(reference) => <li>{reference}</li>}</For>
                  </ul>
                </Show>
              </>
            }
          >
            <Field>
              <Field.Label>{language.t("settings.providers.account.label")}</Field.Label>
              <TextInput
                value={state.label}
                disabled={state.busy}
                onInput={(event) => set("label", event.currentTarget.value)}
              />
            </Field>
            <p class="text-12-regular text-text-weak">{language.t("settings.providers.account.scope")}</p>
            <div class="flex flex-wrap gap-2">
              <Button
                variant="neutral"
                disabled={state.busy || !state.label.trim() || state.label.trim() === account.label}
                onClick={() => void submit("rename")}
              >
                {language.t("common.rename")}
              </Button>
              <Show when={props.edit}>
                {(edit) => (
                  <Button
                    variant="neutral"
                    disabled={state.busy || !item.target?.writable}
                    onClick={() => {
                      close()
                      edit()()
                    }}
                  >
                    {language.t("provider.discovery.manage", { provider: account.label })}
                  </Button>
                )}
              </Show>
            </div>
            <Show when={empty || local?.disabled}>
              <p>{language.t(empty ? "settings.providers.account.empty" : "settings.providers.account.stopped")}</p>
            </Show>
            <div class="flex flex-wrap gap-2">
              <Button
                variant="neutral"
                disabled={state.busy || !writable}
                onClick={() => void submit(local?.disabled ? "enable" : "disable")}
              >
                {language.t(
                  local?.disabled ? "settings.providers.account.enable" : "settings.providers.account.disable",
                )}
              </Button>
              <Button
                variant="neutral"
                disabled={state.busy || !writable || (empty && local?.disabled)}
                onClick={() => void inspect("detach")}
              >
                {language.t("settings.providers.account.detach")}
              </Button>
              <Button variant="ghost-muted" disabled={state.busy} onClick={() => void inspect("delete")}>
                {language.t("settings.providers.account.delete")}
              </Button>
            </div>
          </Show>
          <Show when={state.error}>
            <p role="alert">{state.error}</p>
          </Show>
          <div class="flex justify-end gap-2">
            <Button variant="ghost" disabled={state.busy} onClick={close}>
              {language.t("common.cancel")}
            </Button>
            <Show when={state.confirm}>
              {(action) => (
                <Button disabled={!state.references || state.busy || !current()} onClick={() => void submit(action())}>
                  {language.t("ui.common.confirm")}
                </Button>
              )}
            </Show>
          </div>
        </div>
      </DialogBody>
    </Dialog>
  )
}
