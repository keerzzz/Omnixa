import { createPromptProjectController } from "@/new-session/project/selector"
import { useSettingsSurface } from "@/settings/surface"
import { useTabs, type DraftTab } from "@/shell/tabs/tabs"
import { TabStorage, type AssistantDraft, type WorkDraft, type WorkDraftLinkedAsset } from "@/shell/tabs/schema"
import { useSettingsServers } from "@/settings/servers/inventory"
import { useSearchParams } from "@solidjs/router"
import { createEffect, createMemo, createResource, createSignal, on, untrack } from "solid-js"
import type { ComposerTarget } from "@omnixa/gui-extensions/sdk"
import { createComposerModel } from "@/composer/model"
import { useComposerCommands } from "@/composer/commands"
import { createNewSessionComposerAdapter } from "./composer-adapter"
import { NewSessionView } from "./view"
import { createNewSessionWorkspaceController } from "./workspace/controller"
import { useNewSessionCommands } from "./commands"
import { createDraftMcpControls } from "./mcp"
import type { NewSessionAgentAdoption } from "./composer-adapter"

function assetTargetScope(item: WorkDraftLinkedAsset) {
  if (item.kind === "prompt" || item.kind === "skill" || item.kind === "command")
    return item.target?.scope ?? "location"
  return "location"
}

/** The draft-only Session page. Submitting promotes the draft into a real Session. */
export default function NewSessionPage(props: { draftId: string }) {
  const [search, setSearch] = useSearchParams<{ draftId?: string; prompt?: string }>()
  const tabs = useTabs()
  const servers = useSettingsServers()
  const settingsSurface = useSettingsSurface()

  const draftTab = createMemo(() =>
    tabs.store.find((tab): tab is DraftTab => tab.type === "draft" && tab.draftID === search.draftId),
  )

  const mode = createMemo(() => TabStorage.genericMode(draftTab()))

  const openWorkspaces = () => {
    const draft = draftTab()

    if (servers().length > 1 && draft) {
      settingsSurface.openServer(draft.server, "workspaces")

      return
    }

    settingsSurface.open("workspaces")
  }

  const workspace = createNewSessionWorkspaceController({
    location: () => draftTab()?.location,
    selectedWorktree: () => draftTab()?.worktree,
    selectedBranch: () => draftTab()?.branch,
    setSelectedWorktree: (worktree) => {
      if (search.draftId) tabs.updateDraft(search.draftId, { worktree, location: undefined })
    },
    setSelectedBranch: (branch) => {
      if (search.draftId) tabs.updateDraft(search.draftId, { branch, location: undefined })
    },
    onViewAll: openWorkspaces,
  })

  const mcp = createDraftMcpControls({ draftID: props.draftId, worktree: workspace.selection.value })
  const [agentAdoption, setAgentAdoption] = createSignal<NewSessionAgentAdoption>()

  const composer = createNewSessionComposerAdapter({
    draftID: props.draftId,
    mode,
    worktree: workspace.selection.value,
    branch: workspace.bar.branch,
    submitted: workspace.selection.remember,
    mcp,
    agentAdoption,
  })

  const model = createComposerModel(composer.adapter)
  useComposerCommands({ model: composer.model })

  // A draft is not a Session: it carries its own id and the server and Location its Session would use, never a
  // Session id it has not created.
  const target = createMemo<ComposerTarget>(() => ({
    kind: "draft",
    draftID: props.draftId,
    server: draftTab()?.server,
    location: draftTab()?.location,
  }))

  const project = createPromptProjectController({
    controls: composer.project,
    onDone: model.restoreFocus,
  })

  useNewSessionCommands({
    restoreFocus: model.restoreFocus,
    project: {
      empty: () => !!draftTab()?.recovery || project.empty(),
      open: () => {
        if (!draftTab()?.recovery) project.setOpen(true)
      },
    },
    workspace: {
      enabled: () => !draftTab()?.recovery && workspace.bar.visible(),
      cycle: () => {
        if (!draftTab()?.recovery) workspace.selection.cycle()
      },
    },
  })
  // Focus once the draft loads. restoreFocus reads the stored cursor, so tracking it here would reapply
  // a stale cursor a frame after every key-up and yank the caret from a key pressed in that frame.
  createEffect(
    on(composer.ready, (ready) => {
      if (ready) model.restoreFocus()
    }),
  )
  createEffect(() => {
    if (!composer.ready()) return
    untrack(() => {
      const text = search.prompt

      if (!text) return
      composer.adapter.state.set([{ type: "text", content: text, start: 0, end: text.length }], text.length)
      setSearch({ ...search, prompt: undefined })
    })
  })
  const ready = Promise.resolve()

  const [suspendUntilPromptReady] = createResource(
    () => composer.ready.promise ?? ready,
    (promise) => promise.then(() => true),
  )

  return (
    <div class="relative size-full overflow-hidden flex flex-col">
      {suspendUntilPromptReady()}
      <div class="flex-1 min-h-0 flex flex-col gap-2 px-[var(--shell-inline-inset,8px)] pb-[var(--shell-bottom-inset,8px)] pt-[var(--shell-top-inset,8px)]">
        <NewSessionView
          composer={model}
          recovery={draftTab()?.recovery}
          target={target()}
          onAgentAdoption={setAgentAdoption}
          pendingAgent={draftTab()?.agent}
          onPendingAgentClear={() => {
            if (search.draftId) tabs.updateDraft(search.draftId, { agent: undefined })
          }}
          project={project}
          workspace={workspace}
          mode={{
            current: mode,
            select: (value) => {
              if (draftTab()?.recovery) return
              if (search.draftId) {
                tabs.updateDraft(search.draftId, {
                  mode: value,
                  ...(value === "assistant" ? {} : { assistant: undefined }),
                })
              }
            },
          }}
          assistant={{
            draft: () => draftTab()?.assistant,
            select: (next: AssistantDraft | undefined) => {
              if (search.draftId) tabs.updateDraft(search.draftId, { assistant: next })
            },
          }}
          work={{
            draft: () => draftTab()?.work,
            removeMount: (target) => {
              const current = draftTab()?.work
              if (!search.draftId || !current) return
              const nextAssets = (current.linkedAssets ?? []).filter(
                (item) =>
                  !(
                    item.kind === target.kind &&
                    item.relativePath === target.relativePath &&
                    assetTargetScope(item) === assetTargetScope(target)
                  ),
              )
              const next: WorkDraft = { ...current, linkedAssets: nextAssets }
              tabs.updateDraft(search.draftId, { work: next })
            },
            clearMounts: () => {
              const current = draftTab()?.work
              if (!search.draftId || !current) return
              const linkedAssets =
                current.source === "workflow" && current.workflowRelativePath
                  ? (current.linkedAssets ?? []).filter(
                      (item) => item.kind === "workflow" && item.relativePath === current.workflowRelativePath,
                    )
                  : []
              tabs.updateDraft(search.draftId, { work: { ...current, linkedAssets } })
            },
          }}
        />
      </div>
    </div>
  )
}
