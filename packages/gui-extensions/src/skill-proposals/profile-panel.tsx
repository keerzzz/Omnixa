import { CustomProfile } from "@omnixa/schema/custom-profile"
import { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { Badge } from "@omnixa/ui/badge"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { errorMessage } from "@omnixa/util/error"
import { Schema } from "effect"
import { createMemo, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { createKeyed, createVisitState, useExtension, type PanelProps, type SessionTargetRef } from "../sdk"
import type { SkillProposalContract } from "./contract"
import type definition from "./index"
import { candidateKey } from "./index"
import { ProfileProposal } from "./profile-proposal"

type Props = Pick<PanelProps, "session" | "screen"> & {
  target: SessionTargetRef
  candidateKey?: string
  embedded?: boolean
  onSelectDependency?: (dependency: CustomProfileProposal.Dependency) => void
}

type Entry = ReturnType<typeof ProfileProposal.list>[number]

const sameCandidate = Schema.toEquivalence(CustomProfile.Candidate)

const decode = Schema.decodeUnknownSync(CustomProfileProposal.Json)

const pendingCopy = {
  proposal_unavailable: "profiles.pending.proposal_unavailable",
  proposal_mismatch: "profiles.pending.proposal_mismatch",
  not_saved: "profiles.pending.not_saved",
  readback_mismatch: "profiles.pending.readback_mismatch",
} as const

export default function ProfileProposalsPanel(props: Props) {
  const scope = createMemo(
    () => ({
      target: props.target,
      identity: [
        props.target.key,
        props.target.id,
        props.session.key,
        props.session.visit,
        props.session.directory,
        props.session.location?.workspaceID,
        props.session.server.attempt,
        props.target.location?.directory,
        props.target.location?.workspaceID,
        props.target.server.client,
        props.target.server.data,
        props.target.server.connected,
        props.target.server.compatible,
        props.target.server.data.session.creating(props.target.id),
        props.target.server.attempt,
      ],
    }),
    undefined,
    {
      equals: (previous, next) => previous?.identity.every((value, index) => value === next?.identity[index]) ?? false,
    },
  )

  return (
    <Show when={scope()} keyed>
      {(scope) => <ProfileList {...props} target={scope.target} />}
    </Show>
  )
}

function ProfileList(props: Props) {
  const ctx = useExtension<typeof definition>()
  const messages = createMemo(() => props.target.server.data.session.message.list(props.target.id))
  const entries = createMemo(() => ProfileProposal.list(messages()))
  const [selected, select] = createVisitState<string | undefined>(undefined)

  const entry = createMemo(
    () => {
      const key = selected() ?? props.candidateKey

      return key ? entries().find((entry) => entry.key === key) : entries().at(-1)
    },
    undefined,
    { equals: (previous, next) => previous?.key === next?.key && previous?.stamp === next?.stamp },
  )

  return (
    <section data-component="profile-proposals-panel" data-embedded={props.embedded ? "true" : undefined}>
      <Show when={!props.embedded}>
        <header data-slot="proposal-header">
          <div data-slot="proposal-title-row">
            <div data-slot="proposal-title-copy">
              <Icon name="brain" size="small" />
              <h2>{ctx.t("profiles.panel.title")}</h2>
            </div>
            <Badge>{entries().length}</Badge>
          </div>
          <p data-slot="proposal-description">{ctx.t("profiles.panel.description")}</p>
        </header>
      </Show>
      <Show when={entries().length > 0} fallback={<p role="status">{ctx.t("profiles.panel.empty")}</p>}>
        <Show when={!props.embedded || entries().length > 1}>
          <nav data-slot="proposal-candidates" aria-label={ctx.t("profiles.panel.candidates")}>
            <For each={entries()}>
              {(value) => (
                <Button
                  size="small"
                  variant="outline"
                  aria-pressed={entry()?.key === value.key}
                  onClick={() => select(value.key)}
                >
                  {value.name}
                </Button>
              )}
            </For>
          </nav>
        </Show>
        <Show when={entry()} keyed fallback={<p role="status">{ctx.t("response.candidateMissing")}</p>}>
          {(value) => <ProfileReview {...props} entry={value} />}
        </Show>
      </Show>
    </section>
  )
}

function ProfileReview(props: Props & { entry: Entry }) {
  const ctx = useExtension<typeof definition>()
  const stored = ctx.stores.responses(props.session)
  const sourceKey = props.session.key
  const target = props.target
  const client = target.server.client
  const attempt = target.server.attempt
  const directory = target.location?.directory
  const workspace = target.location?.workspaceID
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const key = target.key + "\n" + props.entry.key

  const [state, setState] = createStore<{
    proposal: CustomProfileProposal.Output | undefined
    busy: boolean
    confirm: boolean
    error: string
    saved: CustomProfile.Info | undefined
    conflict: CustomProfile.Info | undefined
    provenanceLoading: boolean
    provenanceError: string
  }>({
    proposal: props.entry.proposal,
    busy: false,
    confirm: false,
    error: "",
    saved: undefined,
    conflict: undefined,
    provenanceLoading: false,
    provenanceError: "",
  })

  let provenanceTask: Promise<ProfileProposal.BuildAssetProvenance> | undefined

  const live = () =>
    !ctx.signal.aborted &&
    !controller.signal.aborted &&
    props.session.key === sourceKey &&
    props.target.key === target.key &&
    target.server.client === client &&
    target.server.attempt === attempt &&
    target.location?.directory === directory &&
    target.location?.workspaceID === workspace

  const enabled = () =>
    live() &&
    stored.ready() &&
    target.server.connected &&
    target.server.compatible &&
    !!directory &&
    !target.server.data.session.creating(target.id)

  const intent = () => stored.value?.profiles[key]
  const ready = () => (state.proposal?.status === "ready" ? state.proposal : undefined)

  // Exclude undelivered pending inbox rows so review, refresh, and save evaluate the same delivered history.
  const readProvenance = () =>
    ProfileProposal.resolveBuildAssets(
      target.server.data.session.message.list(target.id),
      props.entry.messageID,
      target.server.data.session.message.more(target.id),
      new Set(target.server.data.session.input.list(target.id)),
    )

  const provenance = createMemo(() => readProvenance())

  const selectedAssetDiffs = createMemo(() => {
    const proposal = ready()
    const origin = provenance()

    if (!proposal || origin.status !== "matched" || origin.assets.length === 0) return []

    return ProfileProposal.diffSelectedAssets(origin.assets, proposal.candidate.profile)
  })

  async function ensureProvenance(): Promise<ProfileProposal.BuildAssetProvenance> {
    const initial = readProvenance()

    if (initial.status !== "unloaded") {
      if (live() && state.provenanceError) setState("provenanceError", "")

      return initial
    }

    if (provenanceTask) return provenanceTask

    const task = (async () => {
      setState({ provenanceLoading: true, provenanceError: "" })

      try {
        let stalled = 0

        while (live() && target.server.data.session.message.more(target.id)) {
          if (readProvenance().status !== "unloaded") break
          const beforeCount = target.server.data.session.message.list(target.id).length
          await target.server.data.session.message.loadMore(target.id, { signal: controller.signal })

          if (!live()) break
          const afterCount = target.server.data.session.message.list(target.id).length

          if (afterCount <= beforeCount && target.server.data.session.message.more(target.id)) {
            stalled += 1

            if (stalled >= 2) {
              setState("provenanceError", ctx.t("profiles.provenanceError"))
              break
            }

            continue
          }

          stalled = 0
        }

        return readProvenance()
      } catch (error) {
        if (live()) setState("provenanceError", errorMessage(error, ctx.t("profiles.provenanceError")))

        return readProvenance()
      }
    })()

    const tracked = task.finally(() => {
      provenanceTask = undefined

      if (live()) setState("provenanceLoading", false)
    })

    provenanceTask = tracked

    return tracked
  }

  async function reconcile(value: SkillProposalContract.ProfileWriteIntent) {
    if (
      !enabled() ||
      value.serverID !== target.server.id ||
      value.sessionID !== target.id ||
      value.directory !== directory ||
      value.workspace !== workspace
    )
      return
    setState({ busy: true, error: "", confirm: false })

    try {
      const [content, catalog] = await Promise.all([
        client["custom-profile"].content(
          { directory, workspace, path: value.candidate.relativePath },
          { signal: controller.signal },
        ),
        client["custom-profile"].list({ directory, workspace }, { signal: controller.signal }),
      ])

      if (!live()) return
      const info = ProfileProposal.current(content, catalog)

      if (!info) throw new Error(ctx.t("profiles.readbackFailed"))

      if (
        !ProfileProposal.matches(value.candidate, info) ||
        (value.revision !== undefined && value.revision !== info.revision)
      ) {
        setState({ conflict: info, saved: undefined, error: ctx.t("profiles.changed") })

        return
      }

      stored.update((draft) => {
        const write = draft.profiles[key]

        if (write) write.revision = info.revision
      })
      await stored.flush()

      if (!live()) return
      setState({ saved: info, conflict: undefined, error: "" })
    } catch (error) {
      if (live()) setState("error", errorMessage(error, ctx.t("profiles.readbackFailed")))
    } finally {
      if (live()) setState("busy", false)
    }
  }

  createKeyed(enabled, () => {
    const value = intent()

    if (value) void reconcile(value)
  })

  createKeyed(
    () => enabled() && provenance().status === "unloaded",
    () => {
      void ensureProvenance()
    },
  )

  async function refresh(confirm = false) {
    if (!enabled() || state.busy) return
    setState({ busy: true, error: "", confirm: false, conflict: undefined, saved: undefined })

    try {
      const [rawProposal, origin] = await Promise.all([
        client["custom-profile"].proposal(
          { sessionID: target.id, messageID: props.entry.messageID, id: props.entry.toolID, directory, workspace },
          { signal: controller.signal },
        ),
        ensureProvenance(),
      ])

      const proposal = decode(rawProposal)

      if (!live()) return

      const diffs =
        proposal.status === "ready" && origin.status === "matched"
          ? ProfileProposal.diffSelectedAssets(origin.assets, proposal.candidate.profile)
          : []

      setState({
        proposal,
        confirm:
          confirm &&
          origin.status !== "unloaded" &&
          proposal.status === "ready" &&
          !proposal.proposed.nameConflict &&
          diffs.length === 0,
      })
    } catch (error) {
      if (live()) setState("error", errorMessage(error, ctx.t("profiles.refreshFailed")))
    } finally {
      if (live()) setState("busy", false)
    }
  }

  async function save(replacement?: CustomProfile.Info) {
    const proposal = ready()
    const value = stored.value

    if (!enabled() || !directory || !proposal || !value || state.busy || (!state.confirm && !replacement)) return
    setState({ busy: true, error: "" })

    try {
      const [rawChecked, origin] = await Promise.all([
        client["custom-profile"].proposal(
          { sessionID: target.id, messageID: props.entry.messageID, id: props.entry.toolID, directory, workspace },
          { signal: controller.signal },
        ),
        ensureProvenance(),
      ])

      const checked = decode(rawChecked)

      if (!live()) return

      if (origin.status === "unloaded") {
        setState({
          proposal: checked,
          confirm: false,
          error: state.provenanceError || ctx.t("profiles.provenanceError"),
        })

        return
      }

      if (
        checked.status !== "ready" ||
        !sameCandidate(checked.candidate, proposal.candidate) ||
        checked.proposed.nameConflict ||
        (!replacement && checked.proposed.revision !== proposal.proposed.revision)
      ) {
        setState({ proposal: checked, confirm: false, error: ctx.t("profiles.changed") })

        return
      }

      if (
        origin.status === "matched" &&
        ProfileProposal.diffSelectedAssets(origin.assets, checked.candidate.profile).length > 0
      ) {
        setState({ proposal: checked, confirm: false, error: ctx.t("profiles.selectedAssetsMismatch") })

        return
      }

      const write: SkillProposalContract.ProfileWriteIntent = {
        candidate: checked.candidate,
        directory,
        workspace,
        serverID: target.server.id,
        sessionID: target.id,
        overwrite: !!replacement,
        baseRevision: replacement?.revision ?? checked.proposed.revision ?? undefined,
      }

      stored.set({ ...value, profiles: { ...value.profiles, [key]: write } })
      await stored.flush()

      if (!enabled()) return

      try {
        const answer = Schema.decodeUnknownSync(Schema.toCodecJson(CustomProfile.Info))(
          await client["custom-profile"].apply(
            {
              directory,
              workspace,
              candidate: write.candidate,
              overwrite: write.overwrite,
              baseRevision: write.baseRevision,
            },
            { signal: controller.signal },
          ),
        )

        if (!live()) return

        if (ProfileProposal.matches(write.candidate, answer)) {
          stored.update((draft) => {
            const current = draft.profiles[key]

            if (current) current.revision = answer.revision
          })
          await stored.flush()
          await reconcile({ ...write, revision: answer.revision })

          return
        }
      } catch {
        if (!live()) return
      }

      await reconcile(write)
    } catch (error) {
      if (live()) setState("error", errorMessage(error, ctx.t("save.intentFailed")))
    } finally {
      if (live()) setState("busy", false)
    }
  }

  async function openDependency(dependency: CustomProfileProposal.Dependency) {
    if (props.onSelectDependency) {
      props.onSelectDependency(dependency)

      return
    }

    if (!stored.value || !enabled()) return

    const modules = {
      skill: "main",
      prompt: "prompts",
      command: "commands",
      agent: "agents",
      workflow: "workflows",
      mcp: "mcps",
      plugin: "plugins",
    } as const

    try {
      stored.update((draft) => {
        draft.targets[dependency.kind] = {
          serverID: target.server.id,
          sessionID: target.id,
          candidateKey: candidateKey(dependency.source.messageID, dependency.source.id),
        }
      })
      await stored.flush()

      if (live()) ctx.layout.open(ctx.id + ":" + modules[dependency.kind], props.session, { tab: "select" })
    } catch (error) {
      if (live()) setState("error", errorMessage(error, ctx.t("response.openError")))
    }
  }

  async function compose() {
    const info = state.saved

    if (!info || !target.location || !enabled()) return
    setState("busy", true)

    try {
      await ctx.sessions.compose({
        source: target,
        location: { ...target.location },
        asset: { kind: "profile", relativePath: info.relativePath, revision: info.revision },
      })
    } catch (error) {
      if (live()) setState("error", errorMessage(error, ctx.t("common.requestFailed")))
    } finally {
      if (live()) setState("busy", false)
    }
  }

  return (
    <div data-component="profile-candidate">
      <Show when={state.proposal} fallback={<p role="status">{ctx.t("profiles.invalid")}</p>}>
        {(proposal) => (
          <>
            <div data-slot="proposal-meta-card">
              <h3>{proposal().name}</h3>
              <p>{proposal().description}</p>
              <dl>
                <dt>{ctx.t("profiles.goal")}</dt>
                <dd>{proposal().goal}</dd>
                <dt>{ctx.t("candidate.target")}</dt>
                <dd>
                  <code>{proposal().relativePath}</code>
                </dd>
                <dt>{ctx.t("candidate.location")}</dt>
                <dd>
                  <code>{directory}</code>
                </dd>
              </dl>
            </div>
            <For
              each={
                [
                  ["profiles.inputs", proposal().inputs],
                  ["profiles.deliverables", proposal().deliverables],
                  ["profiles.acceptance", proposal().acceptance],
                ] as const
              }
            >
              {([title, values]) => (
                <div data-slot="proposal-preview-card">
                  <h3>{ctx.t(title)}</h3>
                  <ul>
                    <For each={values}>{(text) => <li>{text}</li>}</For>
                  </ul>
                </div>
              )}
            </For>
            <div data-slot="proposal-preview-card">
              <h3>{ctx.t("profiles.dependencies")}</h3>
              <For each={proposal().dependencies}>
                {(dependency) => (
                  <div>
                    <p>
                      {dependency.kind}: {dependency.candidate.name} — <code>{dependency.candidate.relativePath}</code>
                    </p>
                    <Show
                      when={proposal().pendingDependencies.find(
                        (value) =>
                          value.dependency.source.messageID === dependency.source.messageID &&
                          value.dependency.source.id === dependency.source.id,
                      )}
                    >
                      {(pending) => <p role="status">{ctx.t(pendingCopy[pending().reason])}</p>}
                    </Show>
                    <Button
                      size="small"
                      variant="outline"
                      disabled={!enabled() || state.busy}
                      onClick={() => void openDependency(dependency)}
                    >
                      {ctx.t("profiles.reviewDependency")}
                    </Button>
                  </div>
                )}
              </For>
            </div>
            <Show when={proposal().diagnostics.length > 0}>
              <div data-slot="proposal-preview-card">
                <h3>{ctx.t("profiles.diagnostics")}</h3>
                <ul>
                  <For each={proposal().diagnostics}>{(item) => <li>{item.message}</li>}</For>
                </ul>
              </div>
            </Show>
            <Show when={ready()}>
              {(value) => (
                <details data-slot="proposal-preview-card">
                  <summary>{ctx.t("profiles.canonical")}</summary>
                  <pre>{JSON.stringify(value().candidate.profile, null, 2)}</pre>
                </details>
              )}
            </Show>
            <Show when={state.provenanceLoading}>
              <p role="status">{ctx.t("profiles.provenanceChecking")}</p>
            </Show>
            <Show when={provenance().status === "unloaded" && !state.provenanceLoading}>
              <p role="alert" data-component="profile-provenance-unverified">
                {state.provenanceError || ctx.t("profiles.provenanceError")}
              </p>
            </Show>
            <Show when={selectedAssetDiffs().length > 0}>
              <div role="alert" data-component="profile-selected-asset-diffs" data-slot="proposal-preview-card">
                <h3>{ctx.t("profiles.selectedAssetsMismatchTitle")}</h3>
                <p>{ctx.t("profiles.selectedAssetsMismatch")}</p>
                <ul>
                  <For each={selectedAssetDiffs()}>
                    {(diff) => (
                      <li>
                        <strong>{diff.expected.kind}</strong>: <code>{diff.expected.relativePath}</code> (
                        <code>{diff.expected.revision.slice(0, 12)}</code>
                        {"target" in diff.expected && diff.expected.target ? ` · ${diff.expected.target.scope}` : ""}
                        {"consumer" in diff.expected && diff.expected.consumer ? ` · ${diff.expected.consumer}` : ""}) —{" "}
                        {diff.reason === "missing"
                          ? ctx.t("profiles.selectedAssetMissing")
                          : ctx.t("profiles.selectedAssetReplaced", { actual: diff.actual ?? "" })}
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>
            <Show when={proposal().status === "pending"}>
              <p role="status">{ctx.t("profiles.pending")}</p>
            </Show>
            <div data-slot="skill-actions">
              <Button size="small" variant="outline" disabled={!enabled() || state.busy} onClick={() => void refresh()}>
                {ctx.t("profiles.refresh")}
              </Button>
              <Show when={ready() && !state.saved && !state.conflict && !state.confirm}>
                <Button
                  size="small"
                  disabled={
                    !enabled() ||
                    state.busy ||
                    state.provenanceLoading ||
                    provenance().status === "unloaded" ||
                    ready()?.proposed.nameConflict ||
                    selectedAssetDiffs().length > 0
                  }
                  onClick={() => void refresh(true)}
                >
                  {ctx.t("confirm.review")}
                </Button>
              </Show>
            </div>
            <Show when={ready()?.proposed.nameConflict}>
              <p role="alert">{ctx.t("profiles.nameConflict")}</p>
            </Show>
          </>
        )}
      </Show>
      <Show when={state.confirm && !state.saved}>
        <div role="group" aria-label={ctx.t("profiles.confirmTitle")} data-component="profile-save-confirm">
          <p>{ctx.t("profiles.confirm")}</p>
          <div data-slot="skill-actions">
            <Button size="small" disabled={!enabled() || state.busy} onClick={() => void save()}>
              {ctx.t("profiles.save")}
            </Button>
            <Button size="small" variant="outline" disabled={state.busy} onClick={() => setState("confirm", false)}>
              {ctx.t("confirm.cancel")}
            </Button>
          </div>
        </div>
      </Show>
      <Show when={state.conflict}>
        {(current) => (
          <div role="group" aria-label={ctx.t("profiles.replaceTitle")} data-slot="proposal-preview-card">
            <h3>{ctx.t("profiles.current")}</h3>
            <p>{current().name}</p>
            <pre>{current().rawYaml ?? JSON.stringify(current().profile, null, 2)}</pre>
            <Button
              size="small"
              disabled={
                !enabled() ||
                state.busy ||
                state.provenanceLoading ||
                provenance().status === "unloaded" ||
                selectedAssetDiffs().length > 0 ||
                !ready()
              }
              onClick={() => void save(current())}
            >
              {ctx.t("profiles.replace")}
            </Button>
            <Button
              size="small"
              variant="outline"
              disabled={state.busy}
              onClick={() => setState({ conflict: undefined, confirm: false })}
            >
              {ctx.t("confirm.cancel")}
            </Button>
          </div>
        )}
      </Show>
      <Show when={state.busy}>
        <p role="status">{ctx.t("save.checking")}</p>
      </Show>
      <Show when={state.error}>
        <div role="alert">
          <p>{state.error}</p>
          <Show when={intent()}>
            {(value) => (
              <Button
                size="small"
                variant="outline"
                disabled={!enabled() || state.busy}
                onClick={() => void reconcile(value())}
              >
                {ctx.t("save.readAgain")}
              </Button>
            )}
          </Show>
        </div>
      </Show>
      <Show when={state.saved}>
        {(info) => (
          <div role="status" data-component="profile-save-result">
            <p>{ctx.t("profiles.saved", { path: info().relativePath })}</p>
            <Button size="small" disabled={!enabled() || state.busy} onClick={() => void compose()}>
              {ctx.t("save.compose")}
            </Button>
          </div>
        )}
      </Show>
    </div>
  )
}
