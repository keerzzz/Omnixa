import type { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { Badge } from "@omnixa/ui/badge"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { errorMessage } from "@omnixa/util/error"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { createVisitState, useExtension, type PanelProps } from "../sdk"
import type definition from "./index"
import { CustomWorkshop } from "./workshop"

interface FocusedDependency {
  readonly key: string
  readonly label: string
}

export default function CustomWorkshopPanel(props: PanelProps) {
  return (
    <Show when={props.session.key} keyed>
      {(_key) => <WorkshopBody session={props.session} screen={props.screen} />}
    </Show>
  )
}

function WorkshopBody(props: Pick<PanelProps, "session" | "screen">) {
  const ctx = useExtension<typeof definition>()
  const ui = () => ctx.stores.ui(props.session)
  const review = () => ctx.uses.review()

  const activeReview = () => {
    const state = review()

    return state.status === "active" ? state.value : undefined
  }

  const [selectedAssetKey, setSelectedAssetKey] = createVisitState<string | undefined>(undefined)
  const [focusedDependency, setFocusedDependency] = createVisitState<FocusedDependency | undefined>(undefined)
  const [dependencyLoading, setDependencyLoading] = createSignal(false)
  const [dependencyError, setDependencyError] = createSignal("")

  const sessionKey = props.session.key
  const sessionID = props.session.id
  const lifecycle = { active: true, loadToken: 0, abort: new AbortController() }
  onCleanup(() => {
    lifecycle.active = false
    lifecycle.abort.abort()
  })

  const mounted = () =>
    lifecycle.active && !ctx.signal.aborted && props.session.key === sessionKey && props.session.id === sessionID

  const summary = createMemo(() => {
    const messages = props.session.server.data.session.message.list(props.session.id)
    const pendingIDs = new Set(props.session.server.data.session.input.list(props.session.id))

    return CustomWorkshop.summarizeWorkshop(messages, pendingIDs)
  })

  const viewMode = () => {
    const store = ui()

    return store.ready() && store.value ? store.value.viewMode : "blueprint"
  }

  // Only default to the latest candidate when no explicit candidate/dependency was requested.
  // An explicitly requested candidate must NEVER silently fall back to saving another asset.
  const activeAsset = createMemo(
    () => {
      const assets = summary().assets
      const key = selectedAssetKey()

      if (key !== undefined) return assets.find((item) => item.key === key)

      return assets.at(-1)
    },
    undefined,
    {
      equals: (previous, next) =>
        previous?.key === next?.key &&
        previous?.kind === next?.kind &&
        previous?.name === next?.name &&
        previous?.relativePath === next?.relativePath &&
        previous?.toolName === next?.toolName,
    },
  )

  const missingRequestedTarget = createMemo(() => {
    const key = selectedAssetKey()

    if (key === undefined || activeAsset()) return undefined
    const target = focusedDependency()

    if (target && target.key === key) return target

    return { key, label: key }
  })

  function setViewMode(mode: "blueprint" | "advanced") {
    ui().update((draft) => {
      draft.viewMode = mode
    })
  }

  function selectAssetPill(key: string) {
    lifecycle.loadToken += 1
    lifecycle.abort.abort()
    lifecycle.abort = new AbortController()
    setDependencyLoading(false)
    setDependencyError("")
    setFocusedDependency(undefined)
    setSelectedAssetKey(key)
  }

  async function loadMissingCandidate(target: FocusedDependency) {
    lifecycle.loadToken += 1
    const token = lifecycle.loadToken
    lifecycle.abort.abort()
    const controller = new AbortController()
    lifecycle.abort = controller
    setDependencyError("")

    const hasTarget = () => summary().assets.some((item) => item.key === target.key)

    if (hasTarget()) {
      setDependencyLoading(false)

      return
    }

    const messages = props.session.server.data.session.message

    if (!messages.more(props.session.id)) {
      setDependencyLoading(false)

      return
    }

    const requestAttempt = props.session.server.attempt
    const stillCurrentRequest = () => mounted() && token === lifecycle.loadToken
    const sameAttempt = () => stillCurrentRequest() && props.session.server.attempt === requestAttempt

    setDependencyLoading(true)

    try {
      let stalled = 0

      while (sameAttempt() && !hasTarget() && messages.more(props.session.id)) {
        const beforeCount = messages.list(props.session.id).length
        await messages.loadMore(props.session.id, { signal: controller.signal })

        if (!sameAttempt()) return

        if (hasTarget()) break
        const afterCount = messages.list(props.session.id).length

        if (afterCount <= beforeCount && messages.more(props.session.id)) {
          stalled += 1

          if (stalled >= 2) break
          continue
        }

        stalled = 0
      }
    } catch (error) {
      if (!stillCurrentRequest() || controller.signal.aborted) return
      setDependencyError(
        ctx.t("dependency.loadError", {
          label: target.label,
          message: errorMessage(error, ctx.t("dependency.missing", { label: target.label })),
        }),
      )
    } finally {
      if (stillCurrentRequest()) setDependencyLoading(false)
    }
  }

  function focusDependency(dependency: CustomProfileProposal.Dependency) {
    const key = `${dependency.source.messageID}:${dependency.source.id}`
    const label = `${dependency.kind}: ${dependency.candidate.name} — ${dependency.candidate.relativePath}`
    const target: FocusedDependency = { key, label }
    setFocusedDependency(target)
    setSelectedAssetKey(key)

    if (!summary().assets.some((item) => item.key === key)) {
      void loadMissingCandidate(target)
    }
  }

  return (
    <section data-component="custom-workshop-panel" aria-label={ctx.t("panel.title")}>
      <header data-slot="workshop-header">
        <div data-slot="workshop-title-row">
          <div data-slot="workshop-title-copy">
            <Icon name="brain" size="small" />
            <h2>{ctx.t("panel.title")}</h2>
          </div>
          <div role="group" aria-label={ctx.t("view.label")} data-slot="workshop-mode-switch">
            <Button
              type="button"
              size="small"
              variant={viewMode() === "blueprint" ? "contrast" : "ghost"}
              aria-pressed={viewMode() === "blueprint"}
              onClick={() => setViewMode("blueprint")}
            >
              {ctx.t("view.blueprint")}
            </Button>
            <Button
              type="button"
              size="small"
              variant={viewMode() === "advanced" ? "contrast" : "ghost"}
              aria-pressed={viewMode() === "advanced"}
              onClick={() => setViewMode("advanced")}
            >
              {ctx.t("view.advanced")}
            </Button>
          </div>
        </div>
        <p data-slot="workshop-description">{ctx.t("panel.description")}</p>
      </header>

      <Show when={summary().goal || summary().selectedAssets.length > 0}>
        <section data-slot="workshop-section" aria-label={ctx.t("section.brief")}>
          <div data-slot="workshop-section-header">
            <h3>{ctx.t("section.brief")}</h3>
            <Show when={summary().selectedAssets.length > 0}>
              <Badge>{ctx.t("refs.count", { count: summary().selectedAssets.length })}</Badge>
            </Show>
          </div>
          <Show when={summary().goal}>{(goal) => <p data-slot="workshop-muted">{goal()}</p>}</Show>
          <Show when={summary().selectedAssets.length > 0}>
            <ul data-slot="workshop-ref-list" data-component="workshop-selected-refs">
              <For each={summary().selectedAssets}>
                {(ref) => (
                  <li>
                    <strong>{ref.kind}</strong>: <code>{ref.relativePath}</code> (
                    <code>{ref.revision.slice(0, 12)}</code>
                    {"target" in ref && ref.target ? ` · ${ref.target.scope}` : ""})
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </section>
      </Show>

      <Show when={review().status === "pending"}>
        <p role="status" data-slot="workshop-muted">
          {ctx.t("review.loading")}
        </p>
      </Show>

      <Show when={review().status === "inactive"}>
        <div role="alert" data-component="workshop-review-unavailable" data-slot="workshop-section">
          <h3>{ctx.t("review.unavailableTitle")}</h3>
          <p data-slot="workshop-muted">{ctx.t("review.unavailableBody")}</p>
        </div>
      </Show>

      <section data-slot="workshop-section" aria-label={ctx.t("section.assets")}>
        <div data-slot="workshop-section-header">
          <h3>{ctx.t("section.assets")}</h3>
          <Badge>{summary().assets.length}</Badge>
        </div>
        <Show
          when={summary().assets.length > 0 || missingRequestedTarget()}
          fallback={<p data-slot="workshop-muted">{ctx.t("section.assetsEmpty")}</p>}
        >
          <Show when={summary().assets.length > 0}>
            <div data-slot="workshop-asset-list" role="group" aria-label={ctx.t("section.assets")}>
              <For each={summary().assets}>
                {(item) => (
                  <Button
                    type="button"
                    size="small"
                    variant={activeAsset()?.key === item.key ? "contrast" : "outline"}
                    aria-pressed={activeAsset()?.key === item.key}
                    data-slot="workshop-asset-item"
                    data-candidate-key={item.key}
                    onClick={() => selectAssetPill(item.key)}
                  >
                    {item.kind}: {item.name}
                  </Button>
                )}
              </For>
            </div>
          </Show>
          <Show when={missingRequestedTarget()}>
            {(missing) => (
              <div
                role={dependencyLoading() ? "status" : "alert"}
                data-component="workshop-dependency-missing"
                data-slot="workshop-inline-review"
              >
                <Show
                  when={dependencyLoading()}
                  fallback={
                    <>
                      <p data-slot="workshop-muted">
                        {dependencyError() || ctx.t("dependency.missing", { label: missing().label })}
                      </p>
                      <Show
                        when={dependencyError() || props.session.server.data.session.message.more(props.session.id)}
                      >
                        <Button
                          type="button"
                          size="small"
                          variant="outline"
                          onClick={() => void loadMissingCandidate(missing())}
                        >
                          {ctx.t("dependency.retry")}
                        </Button>
                      </Show>
                    </>
                  }
                >
                  <p data-slot="workshop-muted">{ctx.t("dependency.loading", { label: missing().label })}</p>
                </Show>
              </div>
            )}
          </Show>
          <Show when={viewMode() === "advanced" && activeAsset()}>
            {(asset) => (
              <p data-slot="workshop-mono" data-component="workshop-asset-advanced">
                {asset().toolName} · {asset().key}
                {asset().relativePath ? ` · ${asset().relativePath}` : ""}
              </p>
            )}
          </Show>
          <Show when={activeReview()}>
            {(contract) => (
              <Show when={activeAsset()} keyed>
                {(asset) => {
                  const AssetReview = contract().AssetReview

                  return (
                    <div data-slot="workshop-inline-review" data-component="workshop-inline-asset-review">
                      <AssetReview
                        session={props.session}
                        screen={props.screen}
                        target={props.session}
                        kind={asset.kind}
                        candidateKey={asset.key}
                      />
                    </div>
                  )
                }}
              </Show>
            )}
          </Show>
        </Show>
      </section>

      <section data-slot="workshop-section" aria-label={ctx.t("section.profile")}>
        <div data-slot="workshop-section-header">
          <h3>{ctx.t("section.profile")}</h3>
          <Badge>{summary().profiles.length}</Badge>
        </div>
        <Show
          when={summary().profiles.length > 0}
          fallback={<p data-slot="workshop-muted">{ctx.t("section.profileEmpty")}</p>}
        >
          <Show when={viewMode() === "advanced"}>
            <ul data-slot="workshop-ref-list" data-component="workshop-profile-advanced">
              <For each={summary().profiles}>
                {(profile) => (
                  <li data-slot="workshop-mono">
                    {profile.name} · {profile.key} · {profile.status} ({profile.pendingDependencyCount}/
                    {profile.dependencyCount})
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <Show when={activeReview()}>
            {(contract) => {
              const ProfileReview = contract().ProfileReview

              return (
                <div data-slot="workshop-inline-review" data-component="workshop-inline-profile-review">
                  <ProfileReview
                    session={props.session}
                    screen={props.screen}
                    target={props.session}
                    onSelectDependency={focusDependency}
                  />
                </div>
              )
            }}
          </Show>
        </Show>
      </section>
    </section>
  )
}
