import { Predicate } from "effect"
import { base64Encode } from "@omnixa/util/encode"
import {
  ClientError,
  type ModelSelection,
  type SessionCreateInput,
  type SessionMessageUser,
} from "@omnixa/client/promise"
import { Session } from "@omnixa/schema/session"
import { ProductMode } from "@omnixa/schema/product-mode"
import { createEffect, createMemo, onCleanup, startTransition } from "solid-js"
import { unwrap } from "solid-js/store"
import type { NewSessionComposerAdapter } from "@/composer/adapter"
import { useComposerState } from "@/composer/persistence"
import { createComposerControls, createComposerModelSelection } from "@/composer/selection"
import { createComposerProjectControls } from "./project/controller"
import { useLanguage } from "@/runtime/i18n/language"
import { useLocal } from "@/providers/models/selection"
import { useData, useServer } from "@/runtime/server/current"
import { type ServerSDK, useServerSDK } from "@/runtime/server/client"
import { useTabs, type DraftTab } from "@/shell/tabs/tabs"
import { isWorkDraftWorkflowBound, type WorkDraft, type WorkDraftLinkedAsset } from "@/shell/tabs/schema"
import { useWorkspaceLocation } from "@/workspaces/location"
import { createWorktree } from "@/workspaces/create"
import { showToast } from "@/shell/notifications/toast"
import { SessionRouteKey, SessionStateKey } from "@/runtime/server/scope"
import { clearSessionMessageHandoff, setSessionMessageHandoff } from "@/session/handoff"
import type { DraftMcpControls } from "./mcp"
import { toSelection } from "@/providers/models/key"

export type NewSessionAgentAdoption =
  | { status: "pending" }
  | {
      status: "adopted"
      input: NonNullable<SessionCreateInput["agentAdoption"]>
      directory: string
      model: ModelSelection
    }

export function createNewSessionComposerAdapter(props: {
  draftID: string
  mode: () => ProductMode.GenericSessionMode | undefined
  worktree: () => string
  branch: () => string | undefined
  submitted: () => void
  mcp: DraftMcpControls
  agentAdoption?: () => NewSessionAgentAdoption | undefined
}) {
  const prompt = useComposerState()
  const state = prompt.capture()
  const local = useLocal()
  const data = useData()
  const server = useServer()
  const serverSDK = useServerSDK()
  const tabs = useTabs()
  const liveDraft = createMemo(() =>
    tabs.store.find((tab): tab is DraftTab => tab.type === "draft" && tab.draftID === props.draftID),
  )
  const location = useWorkspaceLocation()
  const language = useLanguage()
  const model = createComposerModelSelection({ draftID: props.draftID })
  createEffect(() => {
    if (!prompt.ready() || !local.session.ready()) return
    const initial = prompt.model.current()
    local.session.bindDraft(
      props.draftID,
      !initial || "type" in initial ? initial : { ...initial, variant: initial.variant ?? undefined },
    )
  })
  let disposed = false
  let generation = 0
  onCleanup(() => {
    disposed = true
  })
  const baseControls = createComposerControls({ model, draftID: props.draftID })

  const controls = () => {
    const value = baseControls()
    const adoption = props.agentAdoption?.()

    if (adoption?.status === "adopted")
      return {
        ...value,
        agents: {
          ...value.agents,
          options: value.agents.options.includes(adoption.input.root.id)
            ? value.agents.options
            : [...value.agents.options, adoption.input.root.id],
          current: adoption.input.root.id,
          visible: true,
          locked: true,
        },
      }

    if (props.mode() !== "work" || !isWorkDraftWorkflowBound(liveDraft()?.work)) return value

    return {
      ...value,
      agents: {
        ...value.agents,
        locked: true,
        select: (name: string | undefined) => {
          if (name && name !== "meta") {
            showToast({
              title: language.t("newSession.work.workflowLockedAgent"),
            })

            return
          }

          value.agents.select(name)
        },
      },
    }
  }

  const adapter: NewSessionComposerAdapter = {
    kind: "new-session",
    bindings: () => liveDraft()?.modelBindings,
    context: () => {
      const context = liveDraft()?.recovery?.context
      return context ? [...context] : undefined
    },
    state,
    ready: prompt.ready,
    controls,
    working: () => {
      const recovery = liveDraft()?.recovery
      return recovery ? data.session.status(recovery.sessionID) === "running" : false
    },
    submitted: props.submitted,
    async start(selection, submission, message) {
      const mode = props.mode()

      if (!mode) {
        showToast({
          variant: "error",
          title: language.t("prompt.toast.sessionCreateFailed.title"),
          description: language.t("newSession.mode.unsupported"),
        })

        return
      }

      const attempt = ++generation
      const draftID = props.draftID
      const owner = serverSDK.api
      const draft = tabs.draft(draftID)
      const recovery = draft.recovery ? structuredClone(unwrap(draft.recovery)) : undefined
      if (recovery && !recovery.confirmed) {
        const confirmed = await owner.session.inbox
          .cancel({ sessionID: recovery.sessionID, inboxID: recovery.inboxID })
          .then(
            () => true,
            (error: unknown) => {
              showToast({
                title: language.t("session.queue.recoveryUnconfirmed"),
                description: errorMessage(language, error),
                persistent: true,
              })
              return false
            },
          )
        if (!confirmed || disposed || owner !== serverSDK.api || attempt !== generation) return
        await tabs.updateDraft(draftID, { recovery: { ...recovery, confirmed: true } })
        await tabs.flush()
      }
      const draftLocation = draft.location
      const savedLocation = draftLocation ? { ...draftLocation } : undefined
      const workDraft = mode === "work" ? draft.work : undefined
      const assistantDraft = mode === "assistant" ? draft.assistant : undefined
      const workflowLocked = mode === "work" && isWorkDraftWorkflowBound(workDraft)
      const currentDirectory = location().directory

      const projectDirectory =
        data.location.info({ directory: currentDirectory })?.project.canonical ?? currentDirectory

      const worktree = recovery || workDraft ? "main" : props.worktree()
      const branch = workDraft ? undefined : props.branch()
      const adoption = props.agentAdoption?.()

      if (adoption?.status === "pending") {
        showToast({ title: language.t("newSession.agent.confirmBeforeStart") })

        return
      }

      const adopted = adoption?.status === "adopted" ? adoption : undefined
      const adoptionDirectory =
        savedLocation?.directory ??
        (worktree === "main" ? projectDirectory : worktree === "create" ? undefined : worktree)
      const selectionModel = message.selection?.model ?? toSelection(selection.model, selection.variant)

      if (
        adopted &&
        (mode !== "coding" ||
          workflowLocked ||
          !adoptionDirectory ||
          adoptionDirectory !== adopted.directory ||
          JSON.stringify(selectionModel) !== JSON.stringify(adopted.model))
      ) {
        showToast({ title: language.t("newSession.agent.previewAgain") })

        return
      }

      const explicitDraftAgent = local.agent.explicitDraft?.()
      const effectiveAgent =
        adopted?.input.root.id ??
        (workflowLocked ? "meta" : mode === "assistant" ? explicitDraftAgent : selection.agent)
      const mcp = props.mcp.capture()
      const id = recovery?.sessionID ?? Session.ID.create()

      const pending =
        worktree === "create"
          ? tabs.prepareSession(draftID, { server: server.key, sessionId: id }, { message, selection })
          : undefined

      const owned = () => attempt === generation && owner === serverSDK.api
      // A worktree submission transfers to the pending Session when navigation disposes this draft.
      const current = () => owned() && (pending ? !!tabs.pendingSession(server.key, id) : !disposed)

      const requireOwner = () => {
        if (!owned()) throw new ClientError("Transport", { detail: "Session submission owner changed" })
      }

      await pending?.ready

      if (!current()) return

      const sessionDirectory =
        savedLocation?.directory ??
        (await resolveSessionDirectory({
          projectDirectory,
          worktree,
          branch,
          data,
          serverSDK,
          language,
        }))

      if (!current()) return

      if (!sessionDirectory) {
        await pending?.rollback()

        return
      }

      const rollback = async () => {
        if (!pending) return
        data.project.invalidate()
        await data.project.sync().catch(() => undefined)
        await pending.rollback(sessionDirectory)
      }

      const prepared = recovery ? true : await props.mcp.prepare(sessionDirectory, mcp)

      if (!current()) return

      if (!prepared) {
        await rollback()

        if (pending) props.mcp.remember(sessionDirectory, mcp)

        return
      }

      const workPayload = buildWorkSessionCreatePayload(workDraft)

      const created = recovery
        ? {
            id,
            request: owner.session.get({ sessionID: id }).then((session) => {
              requireOwner()
              data.session.remember(structuredClone(session))
              return session
            }),
          }
        : data.session.create({
            id,
            mode,
            ...workPayload,
            ...(effectiveAgent === undefined ? {} : { agent: effectiveAgent }),
            ...(assistantDraft === undefined
              ? {}
              : {
                  assistantAdoption: {
                    source: "preset" as const,
                    presetID: assistantDraft.presetID,
                    presetRevision: assistantDraft.presetRevision,
                  },
                }),
            executorPreference: selection.executorPreference,
            ...(selection.executionSource ? { executionSource: selection.executionSource } : {}),
            model: selectionModel,
            ...(selection.modelBindings ? { modelBindings: selection.modelBindings } : {}),
            ...(adopted === undefined ? {} : { agentAdoption: adopted.input }),
            location: savedLocation ?? { directory: sessionDirectory },
          })

      const creation = created.request.then(
        () => ({ ok: true as const }),
        (error) => {
          if (!current()) return { ok: false as const, error }
          showToast({
            title: language.t(recovery ? "session.queue.recoveryFailed" : "prompt.toast.sessionCreateFailed.title"),
            description: errorMessage(language, error),
          })

          return { ok: false as const, error }
        },
      )

      const canonical = await creation

      if (!current()) return

      if (!canonical.ok) {
        await rollback()

        return
      }

      const afterCreation = async <T>(run: () => Promise<T>) => {
        const result = await creation

        if (!result.ok) throw result.error
        requireOwner()
        const value = await run()
        requireOwner()

        return value
      }

      const sessionKey = SessionStateKey.from(
        serverSDK.scope,
        SessionRouteKey.fromRoute(base64Encode(sessionDirectory), created.id),
      )

      const transferred = Promise.withResolvers<boolean>()

      const cleanupReady = recovery
        ? Promise.resolve(transferred.resolve(true))
        : startTransition(() => {
            // A successful create response can arrive after another client deleted the Session.
            if (!current() || data.session.deleted(created.id)) {
              transferred.resolve(false)

              return
            }

            if (!pending) tabs.updateDraft(draftID, { worktree: undefined, branch: undefined })
            local.session.promote(sessionDirectory, created.id, {
              agent: data.session.get(created.id)?.agent ?? effectiveAgent ?? selection.agent,
              model: selection.model,
              variant: selection.variant ?? null,
              choices: model.remembered(),
              executorPreference: selection.executorPreference,
            })

            if (!pending) tabs.promoteDraft(draftID, { server: server.key, sessionId: created.id })
            submission.retarget(
              prompt.capture(
                { dir: base64Encode(sessionDirectory), id: created.id },
                { server: server.key, scope: serverSDK.scope },
              ),
              { preserveDraft: !!pending },
            )
            transferred.resolve(true)
          })

      // Admission needs the transfer callback; full transition cleanup still follows the first send.
      void cleanupReady.catch(transferred.reject)

      if (!(await transferred.promise)) {
        if (current()) await rollback()
        return
      }
      if (!owned()) return

      return {
        cleanupReady,
        complete: pending ? () => pending.complete(submission.target()) : undefined,
        trackSessionCommit: (sessionID, selection) =>
          local.model.trackSessionCommit(sessionID, selection, () => sessionID === created.id && owned()),
        session: {
          id: created.id,
          directory: sessionDirectory,
          handoff: createMessageHandoff(sessionKey, created.id, serverSDK.event),
          api: {
            command: (input) => afterCreation(() => owner.session.command(input)),
            shell: (input) => afterCreation(() => owner.session.shell(input)),
            switchAgent: (input) => afterCreation(() => owner.session.switchAgent(input)),
            switchModel: (input) => afterCreation(() => owner.session.switchModel(input)),
            selectExecutor: (input) => afterCreation(() => owner.session.selectExecutor(input)),
            revert: { commit: (input) => afterCreation(() => owner.session.revert.commit(input)) },
          },
          data: {
            location: data.location,
            session: {
              setStatus: (sessionID, status) => {
                if (!owned()) return
                data.session.setStatus(sessionID, status)
              },
              selectExecutor: (input) => afterCreation(() => data.session.selectExecutor(input)),
              invalidate: (sessionID) => {
                requireOwner()
                data.session.invalidate(sessionID)
              },
              sync: (sessionID, options) => afterCreation(() => data.session.sync(sessionID, options)),
              readback: (sessionID, options) =>
                afterCreation(async () => {
                  if (options?.children) return data.session.readback(sessionID, options)
                  const publish = data.session.captureReply(sessionID)
                  const info = await owner.session.get({ sessionID })
                  requireOwner()

                  if (!data.session.get(sessionID)) return
                  // Selection needs the original ACK even when a later rename owns the cached title.
                  publish(info)

                  return info
                }),
              prompt: async (input) => {
                requireOwner()

                const admitted = await data.session.prompt({
                  ...input,
                  gate: Promise.all([input.gate, afterCreation(async () => undefined)]),
                  prepare: () =>
                    afterCreation(async () => {
                      await input.prepare?.()
                    }),
                })
                const saved = tabs.store.find((tab) => tab.type === "draft" && tab.draftID === draftID)
                if (owned() && recovery && saved?.type === "draft" && saved.recovery?.context)
                  await tabs
                    .updateDraft(draftID, { recovery: { ...saved.recovery, context: undefined } })
                    .then(() => tabs.flush())
                    .catch(() => showToast({ title: language.t("common.requestFailed") }))
                return admitted
              },
            },
          },
          current: () => data.session.get(created.id),
          admitted: (messageID) =>
            data.session.input.has(created.id, messageID) || !!data.session.message.get(created.id, messageID),
        },
      }
    },
  }

  return {
    adapter,
    project: createComposerProjectControls({ draftId: props.draftID, worktree: props.worktree }),
    model,
    ready: prompt.ready,
  }
}

function createMessageHandoff(key: string, sessionID: string, event: ServerSDK["event"]) {
  let unsubscribe: VoidFunction | undefined

  return {
    set(message: SessionMessageUser) {
      unsubscribe?.()
      setSessionMessageHandoff(key, message)
      unsubscribe = event.on("session.inbox.enqueued", (item) => {
        if (item.data.sessionID !== sessionID || item.data.inboxID !== message.id) return
        unsubscribe?.()
        unsubscribe = undefined
        clearSessionMessageHandoff(key, message.id)
      })
    },
    clear(messageID: string) {
      unsubscribe?.()
      unsubscribe = undefined
      clearSessionMessageHandoff(key, messageID)
    },
  }
}

async function resolveSessionDirectory(input: {
  projectDirectory: string
  worktree: string
  branch?: string
  data: ReturnType<typeof useData>
  serverSDK: ReturnType<typeof useServerSDK>
  language: ReturnType<typeof useLanguage>
}) {
  if (input.worktree === "main") return input.projectDirectory

  if (input.worktree !== "create") return input.worktree

  return createWorktree({
    api: input.serverSDK.api,
    data: input.data,
    directory: input.projectDirectory,
    project: input.data.location.info({ directory: input.projectDirectory })?.project,
    branch: input.branch,
  }).catch((error) => {
    showToast({
      title: input.language.t("prompt.toast.worktreeCreateFailed.title"),
      description: errorMessage(input.language, error),
    })
  })
}

function buildWorkSessionCreatePayload(work: WorkDraft | undefined) {
  if (!work) return undefined

  const assets = (work.linkedAssets ?? []).map(toApiAssetRef)

  if (work.source === "preset" && work.presetID) {
    return {
      ...(work.category ? { presetCategoryId: work.category } : {}),
      workAdoption: {
        source: "preset" as const,
        presetID: work.presetID,
        ...(work.presetRevision ? { presetRevision: work.presetRevision } : {}),
        ...(work.output ? { output: work.output } : {}),
        ...(work.linkedAssets ? { linkedAssets: assets } : {}),
      },
      ...(assets.length > 0 ? { linkedAssets: assets } : {}),
    }
  }

  if (work.source === "workflow" && work.workflowRelativePath && work.workflowRevision) {
    const workflowPath = work.workflowRelativePath
    const extraAssets = assets.filter((item) => !(item.kind === "workflow" && item.relativePath === workflowPath))

    return {
      ...(work.category ? { presetCategoryId: work.category } : {}),
      workAdoption: {
        source: "workflow" as const,
        workflow: {
          kind: "workflow" as const,
          relativePath: workflowPath,
          revision: work.workflowRevision,
        },
        ...(work.output ? { output: work.output } : {}),
        ...(extraAssets.length > 0 ? { linkedAssets: extraAssets } : {}),
      },
      ...(extraAssets.length > 0 ? { linkedAssets: extraAssets } : {}),
    }
  }

  return {
    ...(work.category ? { presetCategoryId: work.category } : {}),
    workAdoption: {
      source: "ad-hoc" as const,
      ...(work.output ? { output: work.output } : {}),
      ...(assets.length > 0 ? { linkedAssets: assets } : {}),
    },
    ...(assets.length > 0 ? { linkedAssets: assets } : {}),
  }
}

function toApiAssetRef(ref: WorkDraftLinkedAsset) {
  if (ref.kind === "prompt" || ref.kind === "skill" || ref.kind === "command") {
    return ref.target
      ? { kind: ref.kind, relativePath: ref.relativePath, revision: ref.revision, target: ref.target }
      : { kind: ref.kind, relativePath: ref.relativePath, revision: ref.revision }
  }

  return { kind: ref.kind, relativePath: ref.relativePath, revision: ref.revision }
}

function errorMessage(language: ReturnType<typeof useLanguage>, cause: unknown) {
  if (Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message)) return cause.message

  if (
    Predicate.hasProperty(cause, "data") &&
    Predicate.hasProperty(cause.data, "message") &&
    Predicate.isString(cause.data.message) &&
    cause.data.message
  )
    return cause.data.message

  return language.t("common.requestFailed")
}
