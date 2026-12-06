import {
  type DelegationDeliveryInfo,
  type DelegationLegacyState,
  type SessionGoalInfo,
  type SessionTaskInfo,
  type SessionTaskOperationInfo,
} from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Badge } from "@omnixa/ui/badge"
import { Collapsible } from "@omnixa/ui/collapsible"
import { Checkbox } from "@omnixa/ui/checkbox"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@omnixa/ui/dialog"
import { Icon } from "@omnixa/ui/icon"
import { resolveAgentColor } from "@omnixa/ui/theme"
import { IconButton } from "@omnixa/ui/icon-button"
import { List } from "@omnixa/ui/list"
import { Markdown } from "@omnixa/session-ui/markdown"
import { SessionProgressIndicatorV2 } from "@omnixa/session-ui/v2/session-progress-indicator-v2"
import { errorMessage } from "@omnixa/util/error"
import { Match, Option, Schema } from "effect"
import { For, Show, createMemo, onCleanup } from "solid-js"
import {
  createKeyed,
  createLatest,
  useExtension,
  type MountedSession,
  type ServerRef,
  type SessionScreen,
  type SessionTargetRef,
} from "../sdk"
import type definition from "./index"
import { TaskDetails } from "./task-details"
import { SessionPanel } from "./session-panel"
import { delegationRunning, executionStatus, operationRunning } from "./execution-status"
import type { CollaborationSection } from "./panel-drafts"
import type { DispatchInput } from "./meta-coordination"
import { CollaborationSections } from "./collaboration-sections"
import { communicationDraft } from "./communication-draft"

type DelegationAction = "interrupt" | "close" | "reconcile" | "retry"

type DelegationControl =
  | { action: Exclude<DelegationAction, "retry">; value: DelegationLegacyState }
  | { action: "retry"; value: DelegationLegacyState; participantID: string; turnID: string }

type SubagentFilter = "all" | "running" | "attention" | "completed"

type MonitorView = "list" | "dag"

type DelegationPanelState = {
  loading: boolean
  read: number
  error: string | undefined
  controlPending: DelegationAction | undefined
  controlError: string | undefined
  controlAck: DelegationAction | undefined
  controlOwner: (() => boolean) | undefined
  resultOwner: (() => boolean) | undefined
  results: Record<string, { pending?: boolean; text?: string; error?: string } | undefined>
  monitor?: { scope: string; filter: MonitorFilter; selected: string | undefined; collapsed?: boolean }
  confirming?: string
  monitorView?: { scope: string; view: MonitorView }
  subagentFilter?: { scope: string; filter: SubagentFilter }
}

type MonitorFilter = "all" | "running" | "attention" | "completed"

type MonitorNode =
  | { kind: "task"; key: string; task: SessionTaskInfo; operation: SessionTaskOperationInfo | undefined }
  | { kind: "operation"; key: string; operation: SessionTaskOperationInfo }
  | { kind: "delegation"; key: string; delegation: DelegationLegacyState }

type Props = {
  session: MountedSession
  screen: SessionScreen
  active: boolean
  childrenOnly?: boolean
  openAdvanced: () => void
  onSelectSection?: (section: CollaborationSection, target?: SessionTargetRef) => void
  onOpenDispatch?: (input: DispatchInput) => void
  pendingAgent?: (serverID: string, sessionID: string) => string | undefined
  openSession: (input: {
    source: MountedSession
    target: SessionTargetRef
    interaction: "interactive" | "readonly"
  }) => void
}

export function DelegationPanel(props: Props) {
  const ctx = useExtension<typeof definition>()
  const work = () => props.session.server.data.session.get(props.session.id)?.mode === "work"

  const server = () => {
    const source = ctx.stores.collaboration(props.session).value?.source

    const id =
      source && (work() || (source.source.kind === "subagent") === !!props.childrenOnly) ? source.serverID : undefined

    return id ? ctx.servers.get(id) : props.session.server
  }

  const selected = createMemo(() => {
    const saved = ctx.stores.views(props.session).value

    return saved?.selected
      ? saved.targets.find(
          (target) => target.serverID === saved.selected?.serverID && target.sessionID === saved.selected.sessionID,
        )
      : undefined
  })

  return (
    <Show
      when={props.childrenOnly || work() ? selected() : undefined}
      keyed
      fallback={
        <Show
          when={!props.childrenOnly ? ctx.stores.collaboration(props.session).value?.task : undefined}
          fallback={
            <Show when={server()} keyed fallback={<p role="status">{ctx.t("session.tasks.offline")}</p>}>
              {(server) => <DelegationContent {...props} server={server} />}
            </Show>
          }
        >
          {(binding) => <TaskDetails {...props} binding={binding()} />}
        </Show>
      }
    >
      {(binding) => (
        <SessionPanel
          session={props.session}
          screen={props.screen}
          active={props.active}
          ready={ctx.stores.views(props.session).ready()}
          binding={binding}
          workInspector={work()}
          onBack={() =>
            ctx.stores.views(props.session).update((draft) => {
              draft.selected = undefined
            })
          }
          onSelectTarget={(target) => {
            const saved = ctx.stores
              .views(props.session)
              .value?.targets.find(
                (binding) => binding.serverID === target.serverID && binding.sessionID === target.sessionID,
              )

            const server = ctx.servers.get(target.serverID)

            if (server)
              props.openSession({
                source: props.session,
                target: ctx.sessions.target({ server, sessionID: target.sessionID }),
                interaction: saved?.interaction ?? "readonly",
              })
          }}
          openSession={props.openSession}
        />
      )}
    </Show>
  )
}

function DelegationContent(props: Props & { server: ServerRef }) {
  const ctx = useExtension<typeof definition>()
  const stored = () => ctx.stores.collaboration(props.session)
  const work = () => props.session.server.data.session.get(props.session.id)?.mode === "work"

  const source = () => {
    const value = stored().value?.source

    return value && (work() || (value.source.kind === "subagent") === !!props.childrenOnly) ? value : undefined
  }

  const targetID = () => source()?.sessionID ?? props.session.id
  const target = () => ctx.sessions.target({ server: props.server, sessionID: targetID() })
  const tasks = createMemo(() => props.server.data.session.task.list(targetID()) ?? [])
  const operations = createMemo(() => props.server.data.session.task.operation.list(targetID()) ?? [])

  const taskSource = () => {
    const value = source()?.source

    return value?.kind === "task" ? value : undefined
  }

  const subagentSource = () => {
    const value = source()?.source

    return value?.kind === "subagent" ? value : undefined
  }

  const memory = createMemo(() =>
    ctx.storage.memory<DelegationPanelState>(`delegations.${props.session.key}`, {
      initial: {
        loading: false,
        read: 0,
        error: undefined,
        controlPending: undefined,
        controlError: undefined,
        controlAck: undefined,
        controlOwner: undefined,
        resultOwner: undefined,
        results: {},
      },
    }),
  )

  const state = () => memory()[0]
  const connected = () => props.server.connected

  const sessionStatus = (id?: string) => executionStatus(props.server, id)

  const response = (id: string | undefined) => {
    if (!id) return undefined

    const latest = props.server.data.session.message
      .list(id)
      .findLast(
        (message) =>
          message.type === "assistant" && message.content.some((part) => part.type === "text" && part.text.trim()),
      )

    if (latest?.type !== "assistant") return undefined

    return latest.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n")
      .trim()
  }

  const delegations = createMemo(() => {
    if (!props.active) return undefined
    const selected = source()?.source
    const items = props.server.data.session.delegation.list(targetID())

    if (!selected) return items

    if (selected.kind !== "task") return []

    return items?.filter((item) => item.delegation.id === selected.delegationID)
  })

  const receipts = createMemo(() => (props.active ? props.server.data.session.delegation.receipts(targetID()) : []))

  const calls = createMemo(() =>
    props.active
      ? props.server.data.session.message.list(targetID()).flatMap((message) =>
          message.type === "assistant"
            ? message.content.flatMap((tool) => {
                if (tool.type !== "tool" || tool.name !== "subagent") return []
                const selected = source()?.source

                if (
                  selected &&
                  (selected.kind !== "subagent" ||
                    selected.assistantMessageID !== message.id ||
                    selected.toolCallID !== tool.id)
                )
                  return []

                const metadata = tool.state.status === "streaming" ? undefined : tool.state.metadata

                return [
                  {
                    key: JSON.stringify([target().key, message.id, tool.id]),
                    parentSessionID: targetID(),
                    messageID: message.id,
                    tool,
                    childID: Option.getOrUndefined(Schema.decodeUnknownOption(Schema.String)(metadata?.sessionID)),
                  },
                ]
              })
            : [],
        )
      : [],
  )

  const subagents = createMemo(() => {
    const groups = new Map<string, ReturnType<typeof calls>>()

    calls().forEach((call) => {
      const key = call.childID ? JSON.stringify([target().key, call.childID]) : call.key
      const existing = groups.get(key)

      if (existing) existing.push(call)

      if (!existing) groups.set(key, [call])
    })

    return Array.from(groups, ([key, items]) => ({ key, childID: items[0]?.childID, calls: items }))
  })

  const capable = () => {
    const pending = props.pendingAgent?.(props.server.id, targetID())
    const identity = props.server.data.session.identity.get(targetID())

    return (!pending || pending === identity?.agent) && identity?.coordination?.available === true
  }

  const subagentFilter = (): SubagentFilter =>
    state().subagentFilter?.scope === target().key ? (state().subagentFilter?.filter ?? "all") : "all"

  const setSubagentFilter = (filter: SubagentFilter) =>
    memory()[1]((draft) => {
      draft.subagentFilter = { scope: target().key, filter }
    })

  const subagentStatusOf = (group: { childID: string | undefined; calls: ReturnType<typeof calls> }) => {
    const id = group.childID
    const child = id ? props.server.data.session.get(id) : undefined
    const owned = child?.parentID === targetID()
    const value = sessionStatus(owned ? id : undefined)
    const toolState = group.calls.at(-1)?.tool.state

    if (child?.outcome === "failed" || toolState?.status === "error") return "failed" as const

    // A call whose child is not loaded yet still reports its own progress.
    if (value === undefined && (toolState?.status === "running" || toolState?.status === "streaming"))
      return "running" as const

    const finished =
      !!response(owned ? id : undefined) ||
      (toolState?.status === "completed" && toolState.metadata?.status === "completed")

    if ((value === "idle" || value === undefined) && finished) return "completed" as const

    return value
  }

  const subagentMatches = (status: ReturnType<typeof subagentStatusOf>, selected: SubagentFilter) => {
    if (selected === "all") return true

    if (selected === "running") return status === "running"

    if (selected === "attention") return status === "waiting" || status === "failed"

    return status === "completed"
  }

  const subagentRank = (status: ReturnType<typeof subagentStatusOf>) => {
    if (status === "waiting" || status === "failed") return 0

    if (status === "running") return 1

    return 2
  }

  const sortedSubagents = createMemo(() => {
    const items = subagents()

    if (!props.childrenOnly) return items

    const activeFilter = subagentFilter()

    return items
      .filter((group) => subagentMatches(subagentStatusOf(group), activeFilter))
      .toSorted((left, right) => subagentRank(subagentStatusOf(left)) - subagentRank(subagentStatusOf(right)))
  })

  const family = createMemo(() => {
    if (!props.active || source()) return []

    return props.server.data.session.family(targetID()).flatMap((id) => {
      const info = props.server.data.session.get(id)

      return info?.parentID ? [info] : []
    })
  })

  // Rows keep the plain item identity so <For> reuses DOM (focus, expansion) across recomputes.
  const relatedDepth = createMemo(() => {
    if (!work()) return new Map<string, number>()

    return new Map(
      stageRows(
        family(),
        (item) => item.id,
        (item) => item.parentID,
        targetID(),
      ).map((row) => [row.item.id, row.depth]),
    )
  })

  const related = createMemo(() => {
    if (work()) return [...relatedDepth().keys()].flatMap((id) => family().find((item) => item.id === id) ?? [])

    const represented = new Set([
      ...calls().flatMap((call) => (call.childID ? [call.childID] : [])),
      ...(delegations() ?? []).flatMap((value) =>
        value.participants.flatMap((participant) => (participant.childSessionID ? [participant.childSessionID] : [])),
      ),
    ])

    const descendants = new Set([targetID()])

    let previousSize = 0

    // A family also contains siblings when this panel is opened on a child.
    // Grow only the branch rooted at this panel's actual session.
    while (previousSize !== descendants.size) {
      previousSize = descendants.size
      family().forEach((child) => {
        if (child.parentID && descendants.has(child.parentID)) descendants.add(child.id)
      })
    }

    return family().filter((item) => descendants.has(item.id) && !represented.has(item.id))
  })

  const subagentRunningCount = createMemo(() => {
    const callRunning = subagents().filter((group) => subagentStatusOf(group) === "running").length
    const relatedRunning = related().filter((child) => sessionStatus(child.id) === "running").length

    return callRunning + relatedRunning
  })

  const subagentTotalCount = createMemo(() => subagents().length + related().length)

  const sourceFound = () => {
    const selected = source()?.source

    if (!selected) return true

    if (selected.kind === "subagent") return calls().length > 0

    return delegations()?.some((item) =>
      item.participants.some((participant) => participant.id === selected.participantID),
    )
  }

  const openRoots = createMemo(() => {
    if (!props.active) return []

    const represented = new Set([
      ...calls().flatMap((call) => (call.childID ? [`${props.server.id}\n${call.childID}`] : [])),
      ...related().map((item) => `${props.server.id}\n${item.id}`),
      ...(delegations() ?? []).flatMap((value) =>
        value.participants.flatMap((participant) =>
          participant.childSessionID ? [`${props.server.id}\n${participant.childSessionID}`] : [],
        ),
      ),
      ...operations().flatMap((operation) =>
        operation.targetSessionID ? [`${props.server.id}\n${operation.targetSessionID}`] : [],
      ),
    ])

    const opened = ctx.sessions
      .list()
      .filter((session) => {
        const info = session.server.data.session.get(session.id)

        return !!info && !info.parentID && !session.pending && session.key !== props.session.key
      })
      .map((session) => ctx.sessions.target({ server: session.server, sessionID: session.id }))

    const retained = (ctx.stores.views(props.session).value?.targets ?? []).flatMap((binding) => {
      const server = ctx.servers.get(binding.serverID)

      return server ? [ctx.sessions.target({ server, sessionID: binding.sessionID })] : []
    })

    return [
      ...new Map(
        [...opened, ...retained].flatMap((session) =>
          session.key !== props.session.key && !represented.has(`${session.server.id}\n${session.id}`)
            ? [[session.key, session] as const]
            : [],
        ),
      ).values(),
    ]
  })

  const filter = () => (state().monitor?.scope === target().key ? state().monitor?.filter : undefined) ?? "all"

  const setMonitor = (filter: MonitorFilter, selected: string | undefined) =>
    memory()[1]((draft) => {
      draft.monitor = {
        scope: target().key,
        filter,
        selected,
        collapsed: draft.monitor?.scope === target().key ? draft.monitor.collapsed : false,
      }
    })

  const nodes = createMemo(() => {
    const taskNodes = tasks().map<MonitorNode>((task) => ({
      kind: "task",
      key: JSON.stringify([target().key, "task", task.id]),
      task,
      operation: task.operationRef
        ? operations().find(
            (operation) =>
              operation.sourceSessionID === task.operationRef?.sourceSessionID &&
              operation.operationID === task.operationRef?.operationID,
          )
        : operations()
            .filter((operation) => operation.taskID === task.id)
            .toSorted(
              (left, right) =>
                Number(left.createdAt) - Number(right.createdAt) || left.operationID.localeCompare(right.operationID),
            )
            .at(-1),
    }))

    return [
      ...taskNodes,
      ...operations()
        .filter(
          (operation) =>
            !tasks().some(
              (task) =>
                task.id === operation.taskID ||
                (task.operationRef?.sourceSessionID === operation.sourceSessionID &&
                  task.operationRef?.operationID === operation.operationID),
            ),
        )
        .map<MonitorNode>((operation) => ({
          kind: "operation",
          key: JSON.stringify([target().key, "operation", operation.operationID]),
          operation,
        })),
      ...(delegations() ?? []).map<MonitorNode>((delegation) => ({
        kind: "delegation",
        key: JSON.stringify([target().key, "delegation", delegation.delegation.id]),
        delegation,
      })),
    ]
  })

  const nodeTitle = (node: MonitorNode) =>
    Match.value(node).pipe(
      Match.when({ kind: "task" }, (value) => value.task.content),
      Match.when(
        { kind: "operation" },
        (value) => value.operation.request.description ?? ctx.t("session.operation.title"),
      ),
      Match.when({ kind: "delegation" }, (value) => value.delegation.delegation.title),
      Match.exhaustive,
    )

  const nodeStatus = (node: MonitorNode) =>
    ctx.t(
      Match.value(node).pipe(
        Match.when({ kind: "task" }, (value) => `session.tasks.status.${value.task.status}` as const),
        Match.when({ kind: "operation" }, (value) => `session.operation.phase.${value.operation.phase}` as const),
        Match.when(
          { kind: "delegation" },
          (value) => `session.collaboration.status.${value.delegation.delegation.status}` as const,
        ),
        Match.exhaustive,
      ),
    )

  const waitingForInput = (node: MonitorNode) => {
    if (node.kind === "delegation")
      return node.delegation.participants.some(
        (participant) =>
          participant.runtimeStatus === "running" && sessionStatus(participant.childSessionID) === "waiting",
      )

    return node.operation?.phase === "running" && sessionStatus(node.operation.targetSessionID) === "waiting"
  }

  const operationStatus = (operation: SessionTaskOperationInfo) =>
    ctx.t(
      operation.phase === "running" && sessionStatus(operation.targetSessionID) === "waiting"
        ? "session.dispatchMonitor.waitingForInput"
        : `session.operation.phase.${operation.phase}`,
    )

  const needsAttention = (node: MonitorNode) => {
    const operation = monitorOperation(node)

    if (waitingForInput(node)) return true

    if (node.kind === "task" && node.task.status === "failed") return true

    if (operation && ["permission_pending", "blocked", "failed", "recovery_required"].includes(operation.phase))
      return true

    if (operation?.sourceSettlement === "conflict") return true

    return (
      node.kind === "delegation" &&
      (node.delegation.delegation.rejectionBlocked ||
        ["waiting_review", "changes_requested", "failed", "recovery_required"].includes(
          node.delegation.delegation.status,
        ))
    )
  }

  const nodeTone = (node: MonitorNode) => {
    const tone = monitorTone(node)

    return needsAttention(node) && tone !== "failed" ? "attention" : tone
  }

  const monitorRunning = (node: MonitorNode) => {
    if (node.kind === "delegation") return delegationRunning(node.delegation, sessionStatus)

    return node.operation ? operationRunning(node.operation, sessionStatus) : false
  }

  const matches = (node: MonitorNode, selected: MonitorFilter) => {
    if (selected === "all") return true

    if (selected === "attention") return needsAttention(node)

    if (selected === "running")
      return Match.value(node).pipe(
        Match.when({ kind: "task" }, (value) => value.task.status === "in_progress"),
        Match.when({ kind: "operation" }, (value) => value.operation.phase === "running"),
        Match.when({ kind: "delegation" }, (value) => value.delegation.delegation.status === "running"),
        Match.exhaustive,
      )

    // A recorded dispatch result never completes its associated Task.
    return node.kind === "task"
      ? node.task.status === "completed"
      : node.kind === "delegation" && node.delegation.delegation.status === "completed"
  }

  const visibleNodes = createMemo(() => nodes().filter((node) => matches(node, filter())))

  const nodeDepth = createMemo(() => {
    if (!work()) return new Map<string, number>()

    return new Map(
      stageRows(
        nodes(),
        (node) => (node.kind === "task" ? node.task.id : node.key),
        (node) => (node.kind === "task" ? node.task.parentID : undefined),
      ).map((row) => [row.item.key, row.depth]),
    )
  })

  // Ordered by the persisted parent links; the list still iterates the original node objects.
  const taskStages = createMemo(() => {
    const visible = visibleNodes()

    if (!work()) return visible

    return [...nodeDepth().keys()].flatMap((key) => visible.find((node) => node.key === key) ?? [])
  })

  const requestOwners = createMemo(() => {
    if (!props.active) return []

    const ids = new Set([
      targetID(),
      ...related().map((item) => item.id),
      ...operations().flatMap((item) => (item.targetSessionID ? [item.targetSessionID] : [])),
      ...(delegations() ?? []).flatMap((item) =>
        item.participants.flatMap((participant) => (participant.childSessionID ? [participant.childSessionID] : [])),
      ),
    ])

    const data = props.server.data.session

    return [...ids].flatMap((id) => {
      const permissions = data.permission.list(id)?.length ?? 0
      const forms = data.form.list(id)?.length ?? 0
      const info = data.get(id)

      return info && (permissions || forms) ? [{ id, title: info.title, permissions, forms }] : []
    })
  })

  const confirmableGoals = createMemo(() => {
    if (!props.active || props.childrenOnly) return []

    return (props.server.data.session.goal.list(targetID()) ?? []).filter(
      (goal) =>
        goal.status === "active" &&
        goal.conditions.some(
          (condition) => condition.kind === "human_acceptance" && !goal.satisfiedConditionIDs.includes(condition.id),
        ),
    )
  })

  const attentionOperations = createMemo(() => {
    if (!props.active || props.childrenOnly) return []

    return nodes().filter((node) => {
      const op = monitorOperation(node)

      return !!op && ["failed", "blocked", "recovery_required"].includes(op.phase)
    })
  })

  const hasAttentionRail = () =>
    requestOwners().length > 0 || confirmableGoals().length > 0 || attentionOperations().length > 0

  async function confirmGoal(goal: SessionGoalInfo) {
    const location = target().location

    if (!connected() || !props.active || !location || state().confirming) return

    memory()[1]((draft) => {
      draft.confirming = goal.id
    })

    try {
      await props.server.data.session.goal.confirm({
        sessionID: targetID(),
        goalID: goal.id,
        directory: location.directory,
        workspace: location.workspaceID,
        expectedRevision: goal.revision,
        evidenceIDs: goal.currentEvidenceIDs ?? [],
        evidenceSetDigest: goal.evidenceSetDigest,
      })

      if (!ctx.signal.aborted && props.active) void loadCollaborations()
    } catch (error) {
      if (!ctx.signal.aborted)
        memory()[1]((draft) => {
          draft.error = errorMessage(error, ctx.t("session.tasks.error.unknown"))
        })
    } finally {
      if (!ctx.signal.aborted)
        memory()[1]((draft) => {
          draft.confirming = undefined
        })
    }
  }

  async function cancelOperation(operationID: string) {
    if (!connected() || !props.active) return

    try {
      await props.server.data.session.task.operation.cancel({ sessionID: targetID(), operationID })

      if (!ctx.signal.aborted && props.active) void loadCollaborations()
    } catch (error) {
      if (!ctx.signal.aborted)
        memory()[1]((draft) => {
          draft.error = errorMessage(error, ctx.t("session.tasks.error.unknown"))
        })
    }
  }

  function steerTargetSession(targetSessionID: string) {
    const root = target()

    communicationDraft(ctx.storage, root).update((draft) => {
      draft.open = true
      draft.replyTo = undefined
      draft.targetSessionID = targetSessionID
      draft.contentKind = "text"
      draft.contentSessionID = root.id
      draft.scope = "reference"
      draft.text = ""
      draft.delivery = "steer"
      draft.trigger = true
      draft.request = undefined
      draft.acknowledged = undefined
    })
    props.onSelectSection?.("comms", root)
  }

  const selectedNode = () =>
    state().monitor?.scope === target().key ? nodes().find((node) => node.key === state().monitor?.selected) : undefined

  const monitorView = (): MonitorView =>
    state().monitorView?.scope === target().key ? (state().monitorView?.view ?? "list") : "list"

  const setMonitorView = (view: MonitorView) =>
    memory()[1]((draft) => {
      draft.monitorView = { scope: target().key, view }
    })

  const dagRows = createMemo(() =>
    stageRows(
      visibleNodes(),
      (node) => (node.kind === "task" ? node.task.id : node.key),
      (node) => (node.kind === "task" ? node.task.parentID : undefined),
    ),
  )

  const nodeOwner = (node: MonitorNode) => {
    if (node.kind === "delegation")
      return ctx.plural("session.dispatchMonitor.participants", node.delegation.participants.length)
    const operation = monitorOperation(node)
    const id = operation?.targetSessionID
    const info = id ? props.server.data.session.get(id) : undefined

    if (info) return info.title

    if (operation?.request.target.type === "new_root")
      return operation.request.target.title ?? ctx.t("session.coordination.target.new_root")

    if (operation) return ctx.t("session.coordination.target.existing_root")

    if (node.kind === "task" && node.task.agentID)
      return ctx.t("session.dispatchMonitor.agent", { name: node.task.agentID })

    return ctx.t("session.dispatchMonitor.sourceSession")
  }

  const listOpen = () => state().monitor?.scope !== target().key || !state().monitor?.collapsed

  const setListOpen = (open: boolean) =>
    memory()[1]((draft) => {
      draft.monitor = { scope: target().key, filter: filter(), selected: selectedNode()?.key, collapsed: !open }
    })

  let overview: HTMLElement | undefined

  const selectNode = (key: string) => {
    setListOpen(true)
    setMonitor(filter(), key)
    overview?.focus({ preventScroll: true })
  }

  const sourceTitle = () =>
    props.server.data.session.get(targetID())?.title ?? ctx.t("session.dispatchMonitor.sourceSession")

  const runningExecutions = () => nodes().filter((node) => monitorRunning(node)).length

  const nodeIcon = (node: MonitorNode) =>
    node.kind === "delegation"
      ? "task"
      : monitorOperation(node)?.request.target.type === "new_root"
        ? "new-session"
        : "task"

  const openTaskDetails = (node: MonitorNode) => {
    if (node.kind === "delegation") return

    ctx.sessions.openTask({
      source: props.session,
      target: {
        server: props.server,
        sourceSessionID: targetID(),
        ...(node.kind === "task"
          ? { taskID: node.task.id, operationID: node.operation?.operationID }
          : { operationID: node.operation.operationID }),
      },
    })
  }

  const controlPending = () => state().controlPending
  const controlAck = () => (state().controlOwner?.() ? state().controlAck : undefined)
  const controlError = () => (state().controlOwner?.() ? state().controlError : undefined)

  const resultKey = (record: DelegationDeliveryInfo) =>
    JSON.stringify([
      record.delegationID,
      record.turnID,
      record.participantID,
      record.deliveryOrigin,
      record.senderParticipantID,
      record.attempt,
    ])

  const resultState = (record: DelegationDeliveryInfo) =>
    state().resultOwner?.() ? state().results[resultKey(record)] : undefined

  async function readResult(record: DelegationDeliveryInfo) {
    if (!props.active || !connected() || resultState(record)?.pending) return
    const server = props.server
    const client = server.client
    const attempt = server.attempt
    const sessionID = targetID()
    const directory = target().location?.directory
    const ui = memory()

    const current = () =>
      !ctx.signal.aborted &&
      targetID() === sessionID &&
      ctx.servers.get(server.id)?.client === client &&
      ctx.servers.get(server.id)?.attempt === attempt &&
      ctx.servers.get(server.id)?.data.session.get(sessionID)?.location.directory === directory

    const owner = ui[0].resultOwner?.() ? ui[0].resultOwner : current

    if (ui[0].resultOwner !== owner)
      ui[1]((state) => {
        state.resultOwner = owner
        state.results = {}
      })
    ui[1]((state) => {
      state.results[resultKey(record)] = { pending: true }
    })

    try {
      const result = await server.data.session.delegation.readResult(sessionID, record)

      if (!current() || ui[0].resultOwner !== owner) return
      ui[1]((state) => {
        state.results[resultKey(record)] = {
          pending: false,
          text: result.text,
          error: result.available ? undefined : ctx.t("session.collaboration.resultUnavailable"),
        }
      })
    } catch (error) {
      if (!current() || ui[0].resultOwner !== owner) return
      ui[1]((state) => {
        state.results[resultKey(record)] = {
          pending: false,
          error: errorMessage(error, ctx.t("session.tasks.error.unknown")),
        }
      })
    }
  }

  async function loadCollaborations(signal = ctx.signal) {
    if (!props.active || !connected() || signal.aborted) return
    const server = props.server
    const client = server.client
    const attempt = server.attempt
    const sessionID = targetID()
    const ui = memory()
    const read = ui[0].read + 1
    ui[1]((state) => {
      state.read = read
      state.loading = true
      state.error = undefined
    })

    try {
      if (!server.data.session.get(sessionID)) {
        await server.data.session.readback(sessionID)

        if (signal.aborted) return
      }

      server.data.session.delegation.invalidate(sessionID)
      await Promise.all([
        server.data.session.readback(sessionID, { children: true }),
        server.data.session.message.sync(sessionID),
        server.data.session.delegation.sync(sessionID),
        server.data.session.task.sync(sessionID),
        server.data.session.task.operation.sync(sessionID),
        server.data.session.identity.sync(sessionID),
        !props.childrenOnly ? server.data.session.goal.sync(sessionID).catch(() => undefined) : Promise.resolve(),
      ])

      if (signal.aborted) return

      if (work() && !source()) {
        const data = server.data.session
        const seen = new Set([sessionID])
        // A cold readback returns immediate children. Follow persisted edges in the shared family cache.
        const queue = related().map((item) => item.id)

        for (const id of queue) {
          if (signal.aborted || server.client !== client || server.attempt !== attempt || targetID() !== sessionID)
            return

          if (seen.has(id)) continue
          seen.add(id)
          await data.readback(id, { children: true })

          for (const child of data.family(id)) if (data.get(child)?.parentID === id) queue.push(child)
        }

        if (signal.aborted) return
        // The Work tree reports pending input, so it reads each stage's requests instead of assuming the open Session
        // already synced them.
        await Promise.all(
          [...seen]
            .flatMap((id) => [data.permission.sync(id), data.form.sync(id)])
            .map((read) => read.catch(() => undefined)),
        )
      }
    } catch (error) {
      if (signal.aborted) return

      if (
        ctx.servers.get(server.id)?.client !== client ||
        ctx.servers.get(server.id)?.attempt !== attempt ||
        targetID() !== sessionID
      )
        return

      if (ui[0].read === read)
        ui[1]((state) => {
          state.error = errorMessage(error, ctx.t("session.tasks.error.unknown"))
        })
    } finally {
      if (!signal.aborted && ui[0].read === read)
        ui[1]((state) => {
          state.loading = false
        })
    }
  }

  async function loadHistory() {
    if (!props.active || !connected()) return

    const server = props.server
    const client = server.client
    const attempt = server.attempt
    const sessionID = targetID()
    const ui = memory()

    try {
      await server.data.session.message.loadMore(sessionID, { signal: ctx.signal })

      if (ctx.signal.aborted) return
    } catch (error) {
      if (
        ctx.signal.aborted ||
        targetID() !== sessionID ||
        props.server.client !== client ||
        props.server.attempt !== attempt
      )
        return

      ui[1]((state) => {
        state.error = errorMessage(error, ctx.t("session.tasks.error.unknown"))
      })
    }
  }

  async function control(request: DelegationControl) {
    if (controlPending() || !connected()) return
    const serverID = props.server.id
    const client = props.server.client
    const attempt = props.server.attempt
    const sessionID = targetID()
    const directory = target().location?.directory
    const key = props.session.key
    const ui = memory()

    const current = () => {
      const server = ctx.servers.get(serverID)

      return (
        server?.client === client &&
        server.attempt === attempt &&
        server.data.session.get(sessionID)?.location.directory === directory
      )
    }

    const input = { delegationID: request.value.delegation.id, directory }
    ui[1]((state) => {
      state.controlPending = request.action
      state.controlError = undefined
      state.controlAck = undefined
      state.controlOwner = current
    })

    try {
      const updated = await Match.value(request).pipe(
        Match.when({ action: "interrupt" }, () => client.delegation.interrupt(input)),
        Match.when({ action: "close" }, () => client.delegation.close(input)),
        Match.when({ action: "retry" }, (request) =>
          client.delegation.retry({ ...input, participantID: request.participantID, turnID: request.turnID }),
        ),
        Match.when({ action: "reconcile" }, () => client.delegation.reconcile({ ...input, decision: "resume" })),
        Match.exhaustive,
      )

      if (ui[0].controlOwner !== current || !current()) return
      // Native/API execution outlives a renderer generation; settle the original memory owner only.
      ctx.servers.get(serverID)?.data.session.delegation.remember(sessionID, updated)
      ui[1]((state) => {
        state.controlAck = request.action
      })

      if (!ctx.signal.aborted && props.session.key === key && props.active) void loadCollaborations()
    } catch (error) {
      if (ui[0].controlOwner !== current || !current()) return
      ui[1]((state) => {
        state.controlError = errorMessage(error, ctx.t("session.tasks.error.unknown"))
      })

      if (!ctx.signal.aborted && props.session.key === key && props.active) void loadCollaborations()
    } finally {
      if (ui[0].controlOwner === current)
        ui[1]((state) => {
          state.controlPending = undefined
        })
    }
  }

  function openResult(id: string) {
    if (ctx.layout.side.opened(props.session)) ctx.layout.side.toggle(props.session)
    ctx.sessions.open({ source: props.session, server: props.server, sessionID: targetID(), reveal: id })
  }

  // Reads stop with panel visibility; the existing Data/SSE owner stays shared with the Session.
  createKeyed(
    () =>
      props.active && connected() && stored().value && target().location
        ? {
            key: target().key,
            sessionID: targetID(),
            client: props.server.client,
            data: props.server.data,
            attempt: props.server.attempt,
            directory: target().location?.directory,
          }
        : undefined,
    (source) => {
      const controller = new AbortController()

      onCleanup(() => controller.abort())
      void loadCollaborations(controller.signal)
      onCleanup(
        source.data.on("task.updated", (event) => {
          if (event.data.sessionID === source.sessionID) void loadCollaborations(controller.signal)
        }),
      )
      onCleanup(
        source.data.listen((event) => {
          if (!event.details.type.startsWith("delegation.") || !("delegationID" in event.details.data)) return
          const id = event.details.data.delegationID

          if (
            ("parentSessionID" in event.details.data && event.details.data.parentSessionID === source.sessionID) ||
            delegations()?.some((item) => item.delegation.id === id)
          )
            void loadCollaborations(controller.signal)
        }),
      )
    },
    {
      equals: (previous, next) =>
        previous.key === next.key &&
        previous.client === next.client &&
        previous.attempt === next.attempt &&
        previous.directory === next.directory,
    },
  )

  return (
    <section
      data-component="session-delegation-panel"
      data-work={work() || undefined}
      data-slot="delegation-list"
      data-live={props.active && connected() ? "true" : "false"}
      aria-label={ctx.t(props.childrenOnly ? "tab.subagents" : "session.collaboration.title")}
    >
      <div data-slot="task-toolbar">
        <h3>{ctx.t(props.childrenOnly ? "tab.subagents" : "session.collaboration.title")}</h3>
        <div data-slot="task-form-actions">
          <Show when={props.childrenOnly && subagentTotalCount() > 0}>
            <span data-slot="subagent-summary">
              {ctx.t("session.subagents.summary", {
                total: subagentTotalCount(),
                running: subagentRunningCount(),
              })}
            </span>
          </Show>
          <IconButton
            type="button"
            size="small"
            variant="ghost"
            disabled={!connected() || state().loading}
            onClick={() => void loadCollaborations()}
            aria-label={ctx.t("session.collaboration.reload")}
            title={ctx.t("session.collaboration.reload")}
            icon={<Icon name="refresh" size="small" />}
          />
          <Show when={!props.childrenOnly && ctx.stores.display.value.meta}>
            <Button
              type="button"
              size="small"
              variant="neutral"
              disabled={!connected() || !capable()}
              title={capable() ? ctx.t("session.coordination.send") : ctx.t("session.coordination.historyOnly")}
              onClick={() => props.onOpenDispatch?.({ target: target() })}
            >
              {ctx.t("session.coordination.send")}
            </Button>
          </Show>
        </div>
      </div>
      <Show when={!props.childrenOnly && ctx.stores.display.value.meta}>
        <CollaborationSections
          selected="dispatch"
          onSelect={(item) => {
            if (item === "dispatch") return

            if (props.onSelectSection) {
              props.onSelectSection(item)

              return
            }

            props.openAdvanced()
          }}
        />
      </Show>
      <Show when={props.childrenOnly && subagents().length > 0}>
        <div data-slot="monitor-filters" role="group" aria-label={ctx.t("session.subagents.filterTitle")}>
          <For each={["all", "running", "attention", "completed"] as const}>
            {(value) => (
              <Button
                type="button"
                size="small"
                variant="ghost"
                aria-label={ctx.t(`session.subagents.filter.${value}`)}
                aria-pressed={subagentFilter() === value}
                onClick={() => setSubagentFilter(value)}
              >
                <span>{ctx.t(`session.subagents.filter.${value}`)}</span>
                <span data-slot="monitor-filter-count">
                  {subagents().filter((group) => subagentMatches(subagentStatusOf(group), value)).length}
                </span>
              </Button>
            )}
          </For>
        </div>
      </Show>
      <Show when={hasAttentionRail()}>
        <section data-slot="work-collaboration-requests" aria-label={ctx.t("session.collaboration.requests")}>
          <h3>{ctx.t("session.collaboration.requests")}</h3>
          <For each={requestOwners()}>
            {(owner) => (
              <Show
                when={work() || owner.id !== targetID()}
                fallback={
                  <p data-slot="attention-current-hint" role="status">
                    {ctx.t("session.dispatchMonitor.currentRequests", {
                      count: owner.permissions + owner.forms,
                    })}
                  </p>
                }
              >
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  onClick={() =>
                    ctx.sessions.open({ source: props.session, server: props.server, sessionID: owner.id })
                  }
                >
                  <Icon name="circle-exclamation" size="small" />
                  {owner.title}:{" "}
                  {ctx.t(
                    owner.permissions && owner.forms
                      ? "session.collaboration.request.both"
                      : owner.permissions
                        ? "session.collaboration.request.permission"
                        : "session.collaboration.request.form",
                  )}
                </Button>
              </Show>
            )}
          </For>
          <For each={confirmableGoals()}>
            {(goal) => (
              <div data-slot="attention-row">
                <span>{goal.objective}</span>
                <Button
                  type="button"
                  size="small"
                  variant="neutral"
                  disabled={!connected() || !!state().confirming}
                  aria-busy={state().confirming === goal.id}
                  onClick={() => void confirmGoal(goal)}
                >
                  {ctx.t("session.goal.confirm", { revision: goal.revision })}
                </Button>
              </div>
            )}
          </For>
          <For each={attentionOperations()}>
            {(node) => (
              <div data-slot="attention-row">
                <span>
                  {nodeTitle(node)} · {nodeStatus(node)}
                </span>
                <Button type="button" size="small" variant="ghost" onClick={() => selectNode(node.key)}>
                  {ctx.t("session.dispatchMonitor.locate")}
                </Button>
              </div>
            )}
          </For>
        </section>
      </Show>
      <Show when={!props.childrenOnly}>
        <section data-slot="dispatch-monitor" aria-label={ctx.t("session.dispatchMonitor.title")}>
          <div data-slot="monitor-heading">
            <h4>
              {ctx.t(
                nodes().some(needsAttention)
                  ? "session.dispatchMonitor.heading.attention"
                  : nodes().some((node) => matches(node, "running"))
                    ? "session.dispatchMonitor.heading.running"
                    : "session.dispatchMonitor.heading.recorded",
              )}
            </h4>
            <Show when={tasks().length}>
              <span data-slot="monitor-task-progress">
                {ctx.plural("session.dispatchMonitor.taskProgress", tasks().length, {
                  completed: tasks().filter((task) => task.status === "completed").length,
                })}
              </span>
            </Show>
          </div>
          <div data-slot="monitor-controls-bar">
            <div data-slot="monitor-filters" role="group" aria-label={ctx.t("session.dispatchMonitor.filterTitle")}>
              <For each={["all", "running", "attention", "completed"] as const}>
                {(value) => (
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    aria-label={ctx.t(`session.dispatchMonitor.filter.${value}`)}
                    aria-pressed={filter() === value}
                    onClick={() => setMonitor(value, undefined)}
                  >
                    <span>{ctx.t(`session.dispatchMonitor.filter.${value}`)}</span>
                    <span data-slot="monitor-filter-count">
                      {nodes().filter((node) => matches(node, value)).length}
                    </span>
                  </Button>
                )}
              </For>
            </div>
            <Show when={!work()}>
              <div data-slot="monitor-view-switch" role="group" aria-label={ctx.t("session.dispatchMonitor.viewTitle")}>
                <For each={["list", "dag"] as const}>
                  {(view) => (
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      aria-pressed={monitorView() === view}
                      onClick={() => setMonitorView(view)}
                    >
                      {ctx.t(`session.dispatchMonitor.view.${view}`)}
                    </Button>
                  )}
                </For>
              </div>
            </Show>
          </div>
          <Show when={!work() && monitorView() === "dag"}>
            <section
              data-slot="monitor-diagram"
              data-layout="dag"
              data-live={props.active && connected() && runningExecutions() > 0 ? "true" : "false"}
              aria-label={ctx.t("session.dispatchMonitor.relationships")}
            >
              <div data-slot="dag-coordinator">
                <Icon name="brain" size="small" />
                <strong>{ctx.t("session.dispatchMonitor.coordinator")}</strong>
                <span title={sourceTitle()}>{sourceTitle()}</span>
              </div>
              <Show when={dagRows().length > 0} fallback={<p data-slot="task-empty">{ctx.t("session.tasks.empty")}</p>}>
                <ul data-slot="dag-tree">
                  <For each={dagRows()}>
                    {(row) => {
                      const deps = () =>
                        row.item.kind === "task" && row.item.task.dependsOn?.length
                          ? row.item.task.dependsOn
                              .map((id) => tasks().find((item) => item.id === id)?.content ?? id)
                              .join(", ")
                          : undefined

                      return (
                        <li data-slot="dag-node-item" style={row.depth ? { "--dag-depth": row.depth } : undefined}>
                          <Button
                            type="button"
                            variant="ghost"
                            data-slot="dag-node-button"
                            data-state={nodeTone(row.item)}
                            data-running={monitorRunning(row.item) ? "true" : "false"}
                            aria-label={ctx.t("session.dispatchMonitor.viewTask", { title: nodeTitle(row.item) })}
                            aria-pressed={selectedNode()?.key === row.item.key}
                            onClick={() => {
                              setMonitorView("list")
                              selectNode(row.item.key)
                            }}
                          >
                            <Icon name={nodeIcon(row.item)} size="small" />
                            <span data-slot="dag-node-copy">
                              <span data-slot="dag-node-title">
                                <strong>{nodeTitle(row.item)}</strong>
                                <Badge>{nodeStatus(row.item)}</Badge>
                              </span>
                              <Show when={deps()}>
                                {(text) => (
                                  <span data-slot="dag-node-deps">
                                    {ctx.t("session.dispatchMonitor.dependsOn", { deps: text() })}
                                  </span>
                                )}
                              </Show>
                            </span>
                            <Show when={needsAttention(row.item)}>
                              <Icon name="circle-exclamation" size="small" />
                            </Show>
                          </Button>
                        </li>
                      )
                    }}
                  </For>
                </ul>
              </Show>
            </section>
            <div data-slot="monitor-map-caption">
              <span>{ctx.plural("session.dispatchMonitor.executions", runningExecutions())}</span>
            </div>
            <p data-slot="monitor-map-hint">{ctx.t("session.dispatchMonitor.relationshipsHint")}</p>
          </Show>
          <section data-slot="monitor-task-list" aria-label={ctx.t("session.tasks.title")}>
            <Collapsible variant="ghost" open={listOpen()} onOpenChange={setListOpen}>
              <Collapsible.Trigger
                type="button"
                data-slot="monitor-list-trigger"
                aria-label={ctx.t("session.tasks.title")}
              >
                <span data-slot="monitor-list-title">{ctx.t("session.tasks.title")}</span>
                <span>{visibleNodes().length}</span>
                <Icon name="chevron-down" size="small" data-slot="monitor-disclosure-chevron" />
              </Collapsible.Trigger>
              <Collapsible.Content>
                <Show
                  when={visibleNodes().length}
                  fallback={
                    <p data-slot="task-empty">
                      {ctx.t(
                        state().loading
                          ? "session.tasks.loading"
                          : nodes().length
                            ? "session.dispatchMonitor.noMatches"
                            : "session.tasks.empty",
                      )}
                    </p>
                  }
                >
                  <ul>
                    <For each={taskStages()}>
                      {(item) => {
                        const depth = () => nodeDepth().get(item.key) ?? 0

                        return (
                          <li
                            data-state={nodeTone(item)}
                            style={depth() ? { "--work-stage-depth": depth() } : undefined}
                          >
                            <Collapsible
                              variant="ghost"
                              open={selectedNode()?.key === item.key}
                              onOpenChange={(open) => setMonitor(filter(), open ? item.key : undefined)}
                            >
                              <div data-slot="monitor-task-heading">
                                <Show
                                  when={item.kind === "task" ? item.task : undefined}
                                  fallback={
                                    <span data-slot="monitor-row-icon">
                                      <Icon name={nodeIcon(item)} size="small" />
                                    </span>
                                  }
                                >
                                  {(task) => (
                                    <Checkbox
                                      readOnly
                                      hideLabel
                                      checked={task().status === "completed"}
                                      indeterminate={task().status === "in_progress"}
                                      icon={
                                        task().status === "in_progress" ? (
                                          <span data-slot="monitor-progress-mark" />
                                        ) : undefined
                                      }
                                    >
                                      {task().content}
                                    </Checkbox>
                                  )}
                                </Show>
                                <Collapsible.Trigger
                                  type="button"
                                  data-slot="monitor-task-row"
                                  aria-label={ctx.t("session.dispatchMonitor.viewTask", { title: nodeTitle(item) })}
                                >
                                  <span data-slot="monitor-row-copy">
                                    <span data-slot="monitor-row-title">
                                      <strong title={nodeTitle(item)}>{nodeTitle(item)}</strong>
                                      <span>{nodeStatus(item)}</span>
                                    </span>
                                    <Show when={item.kind === "task" ? item.operation : undefined}>
                                      {(operation) => (
                                        <span data-slot="monitor-row-phase">
                                          {ctx.t("session.dispatchMonitor.executionStatus", {
                                            status: operationStatus(operation()),
                                          })}
                                        </span>
                                      )}
                                    </Show>
                                    <Show when={item.kind !== "task" && waitingForInput(item)}>
                                      <span data-slot="monitor-evidence">
                                        {ctx.t("session.dispatchMonitor.waitingForInput")}
                                      </span>
                                    </Show>
                                  </span>
                                  <Icon name="chevron-down" size="small" data-slot="monitor-disclosure-chevron" />
                                </Collapsible.Trigger>
                              </div>
                              <Collapsible.Content>
                                <Show when={selectedNode()?.key === item.key ? selectedNode() : undefined}>
                                  {(node) => {
                                    const task = () => {
                                      const selected = node()

                                      return selected.kind === "task" ? selected.task : undefined
                                    }

                                    const operation = () => monitorOperation(node())

                                    const delegation = () => {
                                      const selected = node()

                                      return selected.kind === "delegation" ? selected.delegation : undefined
                                    }

                                    const targetSession = () => operation()?.targetSessionID

                                    return (
                                      <section
                                        data-slot="monitor-overview"
                                        aria-label={ctx.t("session.dispatchMonitor.overview")}
                                        ref={overview}
                                        tabIndex={-1}
                                      >
                                        <p data-slot="monitor-detail-owner">{nodeOwner(node())}</p>
                                        <p data-slot="monitor-description">{nodeTitle(node())}</p>
                                        <Show when={node().kind === "delegation" && waitingForInput(node())}>
                                          <p data-slot="monitor-evidence">
                                            {ctx.t("session.dispatchMonitor.waitingForInput")}
                                          </p>
                                        </Show>
                                        <Show when={operation()}>
                                          {(value) => (
                                            <>
                                              <Show
                                                when={
                                                  value().request.description &&
                                                  value().request.description !== nodeTitle(node())
                                                }
                                              >
                                                <p data-slot="monitor-description">{value().request.description}</p>
                                              </Show>
                                              <div data-slot="monitor-execution-state">
                                                <span>{ctx.t("session.operation.title")}</span>
                                                <Badge>{operationStatus(value())}</Badge>
                                              </div>
                                              <div data-slot="operation-stepper" role="list">
                                                <For each={operationProgressSteps(value())}>
                                                  {(step) => (
                                                    <span
                                                      role="listitem"
                                                      data-slot="operation-step"
                                                      data-state={step.state}
                                                    >
                                                      {ctx.t(`session.dispatchMonitor.step.${step.key}`)}
                                                    </span>
                                                  )}
                                                </For>
                                              </div>
                                              <Show when={value().phase === "settled"}>
                                                <p data-slot="monitor-evidence">
                                                  {ctx.t(
                                                    (value().consumers?.length ?? 0) > 0
                                                      ? "session.dispatchMonitor.consumed"
                                                      : "session.dispatchMonitor.awaitingConsumption",
                                                  )}
                                                </p>
                                              </Show>
                                              <Show when={value().error}>
                                                {(error) => (
                                                  <p data-slot="task-error" role="alert">
                                                    {error().message}
                                                  </p>
                                                )}
                                              </Show>
                                              <Show when={value().result?.text !== undefined}>
                                                <div data-slot="monitor-result">
                                                  <h4>{ctx.t("session.operation.result")}</h4>
                                                  <Markdown text={value().result?.text ?? ""} />
                                                </div>
                                              </Show>
                                              <Show when={value().sourceSettlement}>
                                                {(settlement) => (
                                                  <p data-slot="monitor-evidence">
                                                    {ctx.t(`session.operation.taskUpdate.${settlement()}`)}
                                                  </p>
                                                )}
                                              </Show>
                                              <Show when={value().result}>
                                                <p data-slot="monitor-evidence">
                                                  {ctx.plural(
                                                    "session.dispatchMonitor.consumers",
                                                    value().consumers?.length ?? 0,
                                                  )}
                                                </p>
                                              </Show>
                                            </>
                                          )}
                                        </Show>
                                        <Show
                                          when={
                                            !work() &&
                                            task()?.outputDigest !== undefined &&
                                            task()?.outputDigest !== operation()?.result?.text
                                          }
                                        >
                                          <div data-slot="monitor-result">
                                            <h4>{ctx.t("session.tasks.savedOutput")}</h4>
                                            <Markdown text={task()?.outputDigest ?? ""} />
                                          </div>
                                        </Show>
                                        <Show when={task()?.dependsOn?.length}>
                                          <div data-slot="monitor-dependencies">
                                            <h4>{ctx.t("session.taskDetails.dependencies")}</h4>
                                            <ul>
                                              <For each={task()?.dependsOn}>
                                                {(id) => (
                                                  <li>
                                                    {tasks().find((dependency) => dependency.id === id)?.content ??
                                                      ctx.t("session.dispatchMonitor.unloadedDependency")}
                                                  </li>
                                                )}
                                              </For>
                                            </ul>
                                          </div>
                                        </Show>
                                        <Show when={delegation()}>
                                          {(value) => (
                                            <div data-slot="monitor-participants">
                                              <Show when={value().delegation.rejectionBlocked}>
                                                <p data-slot="task-error" role="alert">
                                                  {value().delegation.rejectionReason ??
                                                    ctx.t("session.collaboration.rejectionBlocked")}
                                                </p>
                                              </Show>
                                              <For each={value().participants}>
                                                {(participant) => (
                                                  <div data-slot="monitor-participant">
                                                    <div data-slot="monitor-section-heading">
                                                      <strong>{participant.target}</strong>
                                                      <Badge>
                                                        {ctx.t(`session.collaboration.role.${participant.role}`)}
                                                      </Badge>
                                                    </div>
                                                    <Show when={participant.childSessionID}>
                                                      {(id) => (
                                                        <Button
                                                          type="button"
                                                          size="small"
                                                          variant="ghost"
                                                          onClick={() =>
                                                            props.openSession({
                                                              source: props.session,
                                                              target: ctx.sessions.target({
                                                                server: props.server,
                                                                sessionID: id(),
                                                              }),
                                                              interaction: "readonly",
                                                            })
                                                          }
                                                        >
                                                          {ctx.t("session.collaboration.viewSession")}
                                                        </Button>
                                                      )}
                                                    </Show>
                                                    <For
                                                      each={value().deliveries?.filter(
                                                        (record) =>
                                                          record.participantID === participant.id && record.current,
                                                      )}
                                                    >
                                                      {(record) => (
                                                        <div data-slot="monitor-result">
                                                          <Badge>
                                                            {ctx.t(`session.collaboration.status.${record.status}`)}
                                                          </Badge>
                                                          <Show when={record.summary}>
                                                            {(summary) => <p>{summary()}</p>}
                                                          </Show>
                                                          <Button
                                                            type="button"
                                                            size="small"
                                                            variant="ghost"
                                                            disabled={!connected() || resultState(record)?.pending}
                                                            onClick={() => void readResult(record)}
                                                          >
                                                            {ctx.t("session.collaboration.openResult")}
                                                          </Button>
                                                          <Show when={resultState(record)?.text !== undefined}>
                                                            <Markdown text={resultState(record)?.text ?? ""} />
                                                          </Show>
                                                          <Show when={resultState(record)?.error}>
                                                            {(error) => (
                                                              <p data-slot="task-error" role="alert">
                                                                {error()}
                                                              </p>
                                                            )}
                                                          </Show>
                                                        </div>
                                                      )}
                                                    </For>
                                                  </div>
                                                )}
                                              </For>
                                            </div>
                                          )}
                                        </Show>
                                        <Show
                                          when={
                                            node().kind !== "delegation" &&
                                            task()?.outputDigest === undefined &&
                                            operation()?.result?.text === undefined
                                          }
                                        >
                                          <p data-slot="task-progress">
                                            {ctx.t(
                                              operation()?.result
                                                ? "session.dispatchMonitor.referencedResult"
                                                : "session.dispatchMonitor.noResult",
                                            )}
                                          </p>
                                        </Show>
                                        <div data-slot="task-form-actions">
                                          <Show when={targetSession()}>
                                            {(id) => (
                                              <Button
                                                type="button"
                                                size="small"
                                                variant="ghost"
                                                onClick={() =>
                                                  props.openSession({
                                                    source: props.session,
                                                    target: ctx.sessions.target({
                                                      server: props.server,
                                                      sessionID: id(),
                                                    }),
                                                    interaction: props.server.data.session.get(id())?.parentID
                                                      ? "readonly"
                                                      : "interactive",
                                                  })
                                                }
                                              >
                                                {ctx.t("session.collaboration.viewSession")}
                                              </Button>
                                            )}
                                          </Show>
                                          <Show when={operation()?.source.type === "model_tool"}>
                                            <Button
                                              type="button"
                                              size="small"
                                              variant="ghost"
                                              onClick={() => {
                                                const source = operation()?.source

                                                if (source?.type === "model_tool") openResult(source.id)
                                              }}
                                            >
                                              {ctx.t("session.collaboration.openTool")}
                                            </Button>
                                          </Show>
                                          <Show
                                            when={
                                              ctx.stores.display.value.meta &&
                                              operation()?.targetSessionID &&
                                              !operationTerminal(operation())
                                            }
                                          >
                                            <Button
                                              type="button"
                                              size="small"
                                              variant="ghost"
                                              onClick={() => {
                                                const id = operation()?.targetSessionID

                                                if (id) steerTargetSession(id)
                                              }}
                                            >
                                              {ctx.t("session.dispatchMonitor.steer")}
                                            </Button>
                                          </Show>
                                          <Show
                                            when={
                                              ctx.stores.display.value.meta &&
                                              capable() &&
                                              !operationTerminal(operation()) &&
                                              operation()
                                            }
                                          >
                                            {(op) => (
                                              <Button
                                                type="button"
                                                size="small"
                                                variant="ghost"
                                                onClick={() =>
                                                  props.onOpenDispatch?.({
                                                    target: target(),
                                                    replace: { operationID: op().operationID, request: op().request },
                                                  })
                                                }
                                              >
                                                {ctx.t("session.dispatchMonitor.replace")}
                                              </Button>
                                            )}
                                          </Show>
                                          <Show
                                            when={
                                              operation() &&
                                              !operation()?.cancelIntent &&
                                              !operationTerminal(operation())
                                            }
                                          >
                                            <Button
                                              type="button"
                                              size="small"
                                              variant="ghost"
                                              disabled={!connected()}
                                              onClick={() => {
                                                const op = operation()

                                                if (op) void cancelOperation(op.operationID)
                                              }}
                                            >
                                              {ctx.t("session.operation.cancel")}
                                            </Button>
                                          </Show>
                                          <Show when={node().kind !== "delegation"}>
                                            <Button
                                              type="button"
                                              size="small"
                                              variant="ghost"
                                              onClick={() => openTaskDetails(node())}
                                            >
                                              {ctx.t("session.taskDetails.title")}
                                            </Button>
                                          </Show>
                                        </div>
                                      </section>
                                    )
                                  }}
                                </Show>
                              </Collapsible.Content>
                            </Collapsible>
                          </li>
                        )
                      }}
                    </For>
                  </ul>
                </Show>
              </Collapsible.Content>
            </Collapsible>
          </section>
        </section>
      </Show>
      <Show when={source()}>
        {(selected) => (
          <section aria-label={ctx.t("session.collaboration.sourceTitle")}>
            <div data-slot="task-metadata">
              <span>{ctx.t(`session.collaboration.source.${selected().source.kind}`)}</span>
              <code>{selected().sessionID}</code>
              <Show when={taskSource()}>
                {(value) => (
                  <>
                    <code>{value().delegationID}</code>
                    <code>{value().participantID}</code>
                  </>
                )}
              </Show>
              <Show when={subagentSource()}>
                {(value) => (
                  <>
                    <code>{value().assistantMessageID}</code>
                    <code>{value().toolCallID}</code>
                  </>
                )}
              </Show>
            </div>
            <Button
              type="button"
              size="small"
              variant="ghost"
              onClick={() =>
                stored().update((draft) => {
                  draft.source = undefined
                })
              }
            >
              {ctx.t("session.collaboration.clearSource")}
            </Button>
            <Show when={!state().loading && !sourceFound()}>
              <p data-slot="task-progress" role="status">
                {ctx.t("session.collaboration.sourceMissing")}
              </p>
            </Show>
          </section>
        )}
      </Show>
      <Show when={state().loading && !delegations()}>
        <p data-slot="task-progress">{ctx.t("session.collaboration.loading")}</p>
      </Show>
      <Show when={state().error}>
        {(message) => (
          <p data-slot="task-error" role="alert">
            {ctx.t("session.collaboration.error.load", { message: message() })}
          </p>
        )}
      </Show>
      <Show when={controlError()}>
        {(message) => (
          <p data-slot="task-error" role="alert">
            {ctx.t("session.collaboration.error.action", { message: message() })}
          </p>
        )}
      </Show>
      <Show when={controlPending() || controlAck()}>
        {(action) => (
          <p data-slot="task-progress" role="status">
            {ctx.t(controlPending() ? "session.collaboration.pending" : `session.collaboration.ack.${action()}`)}
          </p>
        )}
      </Show>
      <Show when={props.childrenOnly && subagents().length > 0 && sortedSubagents().length === 0}>
        <p data-slot="task-empty">{ctx.t("session.subagents.filterEmpty")}</p>
      </Show>
      <Show when={(props.childrenOnly || (work() && !!subagentSource())) && sortedSubagents().length > 0}>
        <section data-slot="subagent-group" aria-label={ctx.t("session.collaboration.subagents")}>
          <For each={sortedSubagents().map((group) => group.key)}>
            {(key) => {
              const group = createMemo(() => sortedSubagents().find((group) => group.key === key))
              const childID = () => group()?.childID

              const child = () => {
                const id = childID()

                return id ? props.server.data.session.get(id) : undefined
              }

              const owned = () => child()?.parentID === targetID()

              const source = createMemo(() => {
                const id = childID()

                if (!props.active || !connected() || !id) return undefined

                return {
                  key: target().key,
                  data: props.server.data,
                  client: props.server.client,
                  attempt: props.server.attempt,
                  read: state().read,
                  childID: id,
                  location: child()?.location,
                }
              })

              const metadata = createLatest(source, async (value, signal) => {
                if (!value.data.session.get(value.childID)) {
                  await value.data.session.readback(value.childID)

                  if (signal.aborted) return
                }

                const session = value.data.session.get(value.childID)

                if (session?.parentID !== targetID()) return

                await Promise.all([
                  value.data.session.message.sync(value.childID),
                  value.data.location.agent.sync(session.location).catch(() => undefined),
                ])

                if (signal.aborted) return
              })

              const status = () => sessionStatus(owned() ? childID() : undefined)

              const agentCoreColor = () => {
                const session = owned() ? child() : undefined

                const agent = session?.agent
                  ? props.server.data.location.agent
                      .list(session.location)
                      ?.find((agent) => agent.id === session.agent || agent.name === session.agent)
                  : undefined

                return agent ? resolveAgentColor(agent.name, agent.color).v2Color : "currentColor"
              }

              const preview = () => {
                const text = response(owned() ? childID() : undefined)

                if (text) return text

                const state = group()?.calls.at(-1)?.tool.state

                if (!state || state.status === "streaming") return undefined

                const description = Option.getOrUndefined(
                  Schema.decodeUnknownOption(Schema.String)(state.input.description).pipe(
                    Option.filter((value) => value.trim() !== child()?.title?.trim()),
                  ),
                )

                // The core's running result acknowledges background admission, not a child response.
                if (
                  state.status === "running" ||
                  (state.status === "completed" && state.metadata?.status === "running")
                )
                  return description

                const output = state.content
                  ?.flatMap((part) => (part.type === "text" ? [part.text] : []))
                  .join("\n")
                  .trim()

                const opening = `<subagent sessionID="${childID()}" state="completed">\n`
                const closing = "\n</subagent>"

                // Only unwrap the core's completed tool result for this exact child.
                if (
                  state.status === "completed" &&
                  state.metadata?.status === "completed" &&
                  childID() &&
                  output?.startsWith(opening) &&
                  output.endsWith(closing)
                )
                  return output.slice(opening.length, -closing.length).trim() || description

                return output || (state.status === "error" ? state.error.message : description)
              }

              const hasCompletedResponse = () => {
                if (response(owned() ? childID() : undefined)) return true

                const state = group()?.calls.at(-1)?.tool.state

                return state?.status === "completed" && state.metadata?.status === "completed"
              }

              const displayStatus = () => {
                const value = status()

                if (value === "idle" && hasCompletedResponse()) return "completed"

                return value
              }

              const formattedPreview = () => {
                const raw = preview()

                if (!raw) return undefined

                return formatSubagentPreview(raw)
              }

              return (
                <article
                  data-slot="subagent-session"
                  data-state={status()}
                  aria-label={ctx.t("session.collaboration.subagent", { id: childID() ?? key })}
                >
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    data-slot="subagent-row"
                    aria-label={child()?.title ?? ctx.t("session.collaboration.status.starting")}
                    disabled={!owned() || !childID() || !ctx.stores.views(props.session).ready()}
                    onClick={() => {
                      const id = childID()

                      if (id)
                        props.openSession({
                          source: props.session,
                          target: ctx.sessions.target({ server: props.server, sessionID: id }),
                          interaction: "readonly",
                        })
                    }}
                  >
                    <Show
                      when={status() === "running"}
                      fallback={
                        <Icon
                          name="subagent"
                          size="normal"
                          class="subagent-row-icon"
                          style={{ "--omnxa-core-color": agentCoreColor() }}
                        />
                      }
                    >
                      <SessionProgressIndicatorV2
                        variant="agent"
                        coreColor={agentCoreColor()}
                        class="subagent-row-icon"
                      />
                    </Show>
                    <span data-slot="subagent-row-copy">
                      <span data-slot="subagent-row-title">
                        <h4>{child()?.title ?? ctx.t("session.collaboration.status.starting")}</h4>
                        <Show when={displayStatus()}>
                          {(value) => (
                            <Badge
                              data-slot="subagent-session-status"
                              variant={value() === "running" ? "accent" : "neutral"}
                            >
                              {ctx.t(`session.collaboration.status.${value()}`)}
                            </Badge>
                          )}
                        </Show>
                      </span>
                      <Show when={formattedPreview()}>
                        {(text) => <span data-slot="subagent-row-preview">{text()}</span>}
                      </Show>
                    </span>
                    <Icon name="chevron-right" size="small" class="subagent-row-chevron" />
                  </Button>
                  <Show when={childID() && !child() && connected()}>
                    <p data-slot="task-progress" role={metadata.error ? "alert" : "status"}>
                      {ctx.t(
                        metadata.error
                          ? "session.collaboration.childUnavailable"
                          : "session.collaboration.childLoading",
                      )}
                    </p>
                  </Show>
                  <Show when={child() && !owned()}>
                    <p data-slot="task-error" role="alert">
                      {ctx.t("session.collaboration.childMismatch")}
                    </p>
                  </Show>
                </article>
              )
            }}
          </For>
        </section>
      </Show>
      <Show when={(props.childrenOnly || work()) && related().length > 0}>
        <section
          data-slot="collaboration-related-group"
          aria-label={ctx.t(work() ? "session.collaboration.stages" : "session.collaboration.related")}
        >
          <h3>{ctx.t(work() ? "session.collaboration.stages" : "session.collaboration.related")}</h3>
          <For each={related()}>
            {(child) => {
              const depth = () => relatedDepth().get(child.id) ?? 0

              const source = createMemo(() =>
                props.active && connected()
                  ? {
                      key: target().key,
                      data: props.server.data,
                      client: props.server.client,
                      attempt: props.server.attempt,
                      read: state().read,
                      childID: child.id,
                      location: child.location,
                    }
                  : undefined,
              )

              createLatest(source, async (value, signal) => {
                await Promise.all([
                  value.data.session.message.sync(value.childID),
                  value.data.location.agent.sync(value.location).catch(() => undefined),
                ])

                if (signal.aborted) return
              })

              const status = () => sessionStatus(child.id)

              const agentCoreColor = () => {
                const agent = child.agent
                  ? props.server.data.location.agent
                      .list(child.location)
                      ?.find((agent) => agent.id === child.agent || agent.name === child.agent)
                  : undefined

                return agent ? resolveAgentColor(agent.name, agent.color).v2Color : "currentColor"
              }

              return (
                <article
                  data-slot="collaboration-related-session"
                  data-state={status()}
                  data-depth={work() ? depth() : undefined}
                  style={depth() ? { "--work-stage-depth": depth() } : undefined}
                >
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    data-slot="subagent-row"
                    aria-label={child.title}
                    disabled={!ctx.stores.views(props.session).ready()}
                    onClick={() =>
                      props.openSession({
                        source: props.session,
                        target: ctx.sessions.target({ server: props.server, sessionID: child.id }),
                        interaction: "readonly",
                      })
                    }
                  >
                    <Show
                      when={status() === "running"}
                      fallback={
                        <Icon
                          name="subagent"
                          size="normal"
                          class="subagent-row-icon"
                          style={{ "--omnxa-core-color": agentCoreColor() }}
                        />
                      }
                    >
                      <SessionProgressIndicatorV2
                        variant="agent"
                        coreColor={agentCoreColor()}
                        class="subagent-row-icon"
                      />
                    </Show>
                    <span data-slot="subagent-row-copy">
                      <span data-slot="subagent-row-title">
                        <h4>{child.title}</h4>
                        <Show when={status()}>
                          {(value) => (
                            <Badge
                              data-slot="subagent-session-status"
                              variant={value() === "running" ? "accent" : "neutral"}
                            >
                              {ctx.t(`session.collaboration.status.${value()}`)}
                            </Badge>
                          )}
                        </Show>
                      </span>
                      <Show
                        when={
                          (!work() ||
                            child.controller?.kind !== "child" ||
                            child.controller.source.kind !== "workflow") &&
                          response(child.id)
                        }
                      >
                        {(text) => <span data-slot="subagent-row-preview">{text()}</span>}
                      </Show>
                    </span>
                    <Icon name="chevron-right" size="small" class="subagent-row-chevron" />
                  </Button>
                </article>
              )
            }}
          </For>
        </section>
      </Show>
      <Show
        when={
          props.childrenOnly &&
          !state().loading &&
          delegations() &&
          !delegations()?.length &&
          !subagents().length &&
          !related().length
        }
      >
        <p data-slot="task-empty">{ctx.t("session.collaboration.childrenEmpty")}</p>
      </Show>
      <Show when={!props.childrenOnly && delegations()?.length}>
        <Collapsible variant="ghost" data-slot="monitor-technical-records">
          <Collapsible.Trigger type="button">
            <Collapsible.Arrow />
            {ctx.t("session.dispatchMonitor.technical")}
          </Collapsible.Trigger>
          <Collapsible.Content>
            <Show when={!props.childrenOnly && delegations()?.length}>
              <h3 data-slot="collaboration-group-heading">{ctx.t("session.collaboration.delegations")}</h3>
            </Show>
            <Show when={!props.childrenOnly ? delegations() : undefined}>
              {(items) => (
                <For each={items()}>
                  {(value) => (
                    <article
                      data-slot="delegation-row"
                      data-state={value.delegation.status}
                      aria-label={ctx.t("session.collaboration.delegation", { id: value.delegation.id })}
                    >
                      <h4>
                        <span
                          data-slot="task-running-indicator"
                          data-running={delegationRunning(value, sessionStatus) ? "true" : "false"}
                          aria-hidden="true"
                        />
                        {value.delegation.title}
                      </h4>
                      <div data-slot="task-metadata">
                        <Collapsible variant="ghost" data-slot="task-disclosure">
                          <Collapsible.Trigger type="button">
                            <Collapsible.Arrow />
                            {ctx.t("session.collaboration.details")}
                          </Collapsible.Trigger>
                          <Collapsible.Content>
                            <code>{value.delegation.id}</code>
                          </Collapsible.Content>
                        </Collapsible>
                        <Badge>{ctx.t(`session.collaboration.status.${value.delegation.status}`)}</Badge>
                        <Show when={value.softExpired}>
                          <span>{ctx.t("session.collaboration.softExpired")}</span>
                        </Show>
                      </div>
                      <Show when={value.delegation.latestRevisionDigest}>
                        {(digest) => (
                          <Collapsible variant="ghost" data-slot="delegation-revision">
                            <Collapsible.Trigger type="button">
                              <Collapsible.Arrow />
                              {ctx.t("session.collaboration.revisionDetails")}
                            </Collapsible.Trigger>
                            <Collapsible.Content>
                              <code>{digest()}</code>
                            </Collapsible.Content>
                          </Collapsible>
                        )}
                      </Show>
                      <Show when={value.delegation.rejectionBlocked}>
                        <p data-slot="task-error">
                          {value.delegation.rejectionReason ?? ctx.t("session.collaboration.rejectionBlocked")}
                        </p>
                      </Show>
                      <Show when={value.barrier}>
                        {(barrier) => (
                          <p>
                            {ctx.t(
                              barrier().passed
                                ? "session.collaboration.reviewPassed"
                                : "session.collaboration.reviewBlocked",
                            )}
                            {barrier().reason ? ` · ${barrier().reason}` : ""}
                          </p>
                        )}
                      </Show>
                      <Show when={value.reviews?.length}>
                        <Collapsible variant="ghost" data-slot="delegation-review">
                          <Collapsible.Trigger type="button">
                            <Collapsible.Arrow />
                            <span>{ctx.t("session.collaboration.reviewDetails")}</span>
                          </Collapsible.Trigger>
                          <Collapsible.Content>
                            <For each={value.reviews}>
                              {(review) => (
                                <p data-slot="delegation-review">
                                  <code>{review.participantID}</code> · {review.verdict} ·{" "}
                                  <code>{review.reviewedRevisionDigest}</code>
                                  <Show when={review.summary}> · {review.summary}</Show>
                                  <For each={review.findings}>
                                    {(finding) => (
                                      <span>
                                        {" "}
                                        · {finding.severity}: {finding.summary}
                                      </span>
                                    )}
                                  </For>
                                </p>
                              )}
                            </For>
                          </Collapsible.Content>
                        </Collapsible>
                      </Show>
                      <ul data-slot="task-list">
                        <For each={value.participants}>
                          {(participant) => (
                            <li
                              data-slot="delegation-participant"
                              aria-current={taskSource()?.participantID === participant.id ? "true" : undefined}
                              aria-label={ctx.t("session.collaboration.participant", {
                                target: participant.target,
                                id: participant.id,
                              })}
                            >
                              <div data-slot="task-row-content">
                                <p>{participant.target}</p>
                                <div data-slot="task-metadata">
                                  <Collapsible variant="ghost" data-slot="task-disclosure">
                                    <Collapsible.Trigger type="button">
                                      <Collapsible.Arrow />
                                      {ctx.t("session.collaboration.details")}
                                    </Collapsible.Trigger>
                                    <Collapsible.Content>
                                      <code>{participant.id}</code>
                                      <Show when={participant.externalThreadID}>{(id) => <code>{id()}</code>}</Show>
                                    </Collapsible.Content>
                                  </Collapsible>
                                  <span>{participant.provider}</span>
                                  <span>{ctx.t(`session.collaboration.role.${participant.role}`)}</span>
                                  <Badge>{ctx.t(`session.collaboration.status.${participant.phase}`)}</Badge>
                                  <Show when={participant.runtimeStatus}>
                                    {(status) => <span>{ctx.t(`session.collaboration.status.${status()}`)}</span>}
                                  </Show>
                                </div>
                              </div>
                              <Show when={participant.childSessionID}>
                                {(id) => (
                                  <div data-slot="task-form-actions">
                                    <Button
                                      type="button"
                                      size="small"
                                      variant="ghost"
                                      disabled={!ctx.stores.views(props.session).ready()}
                                      onClick={() =>
                                        props.openSession({
                                          source: props.session,
                                          target: ctx.sessions.target({ server: props.server, sessionID: id() }),
                                          interaction: "readonly",
                                        })
                                      }
                                    >
                                      {ctx.t("session.collaboration.viewSession")}
                                    </Button>
                                    <Button
                                      type="button"
                                      size="small"
                                      variant="ghost"
                                      onClick={() =>
                                        ctx.sessions.open({
                                          source: props.session,
                                          server: props.server,
                                          sessionID: id(),
                                        })
                                      }
                                    >
                                      {ctx.t("session.collaboration.openSession")}
                                    </Button>
                                  </div>
                                )}
                              </Show>
                              <For
                                each={receipts().filter(
                                  (record) =>
                                    record.receipt.delegationID === value.delegation.id &&
                                    record.receipt.participantID === participant.id &&
                                    !value.deliveries?.some(
                                      (delivery) =>
                                        delivery.participantID === participant.id &&
                                        delivery.receipt?.inputID === record.receipt.inputID,
                                    ),
                                )}
                              >
                                {(record) => (
                                  <div data-slot="delegation-receipt">
                                    <span>
                                      {ctx.t("session.collaboration.attempt", {
                                        attempt: record.receipt.attempt,
                                        status: ctx.t(`session.collaboration.status.${record.status}`),
                                      })}
                                    </span>
                                    <Show when={record.text !== undefined}>
                                      <Collapsible variant="ghost" data-slot="delegation-result">
                                        <Collapsible.Trigger type="button">
                                          <Collapsible.Arrow />
                                          {ctx.t("session.collaboration.openToolOutput")}
                                        </Collapsible.Trigger>
                                        <Collapsible.Content>
                                          <pre>{record.text}</pre>
                                        </Collapsible.Content>
                                      </Collapsible>
                                    </Show>
                                    <Button
                                      type="button"
                                      size="small"
                                      variant="ghost"
                                      onClick={() => openResult(record.source.id)}
                                    >
                                      {ctx.t("session.collaboration.openTool")}
                                    </Button>
                                  </div>
                                )}
                              </For>
                              <For each={value.deliveries?.filter((record) => record.participantID === participant.id)}>
                                {(record) => {
                                  const source = () =>
                                    record.source?.type === "tool"
                                      ? record.source
                                      : receipts().find(
                                          (local) =>
                                            local.receipt.delegationID === record.delegationID &&
                                            local.receipt.participantID === record.participantID &&
                                            local.receipt.inputID === record.receipt?.inputID,
                                        )?.source

                                  return (
                                    <div data-slot="delegation-receipt">
                                      <span>
                                        {ctx.t("session.collaboration.attempt", {
                                          attempt: record.attempt,
                                          status: ctx.t(`session.collaboration.status.${record.status}`),
                                        })}
                                      </span>
                                      <Show when={!record.current}>
                                        <span>{ctx.t("session.collaboration.previousAttempt")}</span>
                                      </Show>
                                      <Collapsible variant="ghost" data-slot="task-disclosure">
                                        <Collapsible.Trigger type="button">
                                          <Collapsible.Arrow />
                                          {ctx.t("session.collaboration.details")}
                                        </Collapsible.Trigger>
                                        <Collapsible.Content>
                                          <Show when={record.parentTaskID}>{(id) => <code>{id()}</code>}</Show>
                                          <Show when={record.externalTurnID}>{(id) => <code>{id()}</code>}</Show>
                                        </Collapsible.Content>
                                      </Collapsible>
                                      <Show when={record.summary}>{(text) => <p>{text()}</p>}</Show>
                                      <Button
                                        type="button"
                                        size="small"
                                        variant="ghost"
                                        disabled={!connected() || resultState(record)?.pending}
                                        onClick={() => void readResult(record)}
                                      >
                                        {ctx.t("session.collaboration.openResult")}
                                      </Button>
                                      <Show when={source()}>
                                        {(source) => (
                                          <Button
                                            type="button"
                                            size="small"
                                            variant="ghost"
                                            onClick={() => openResult(source().id)}
                                          >
                                            {ctx.t("session.collaboration.openTool")}
                                          </Button>
                                        )}
                                      </Show>
                                      <Show when={resultState(record)?.text !== undefined}>
                                        <pre data-slot="delegation-full-result">{resultState(record)?.text}</pre>
                                      </Show>
                                      <Show when={resultState(record)?.error}>
                                        {(error) => (
                                          <p role="alert" data-slot="task-error">
                                            {error()}
                                          </p>
                                        )}
                                      </Show>
                                      <Show
                                        when={
                                          record.current &&
                                          record.provider === "internal" &&
                                          ["failed", "cancelled", "recovery_required"].includes(record.status)
                                        }
                                      >
                                        <Button
                                          type="button"
                                          size="small"
                                          variant="ghost"
                                          disabled={!connected() || !!controlPending()}
                                          onClick={() =>
                                            void control({
                                              action: "retry",
                                              value,
                                              participantID: record.participantID,
                                              turnID: record.turnID,
                                            })
                                          }
                                        >
                                          {ctx.t("session.collaboration.retry")}
                                        </Button>
                                      </Show>
                                    </div>
                                  )
                                }}
                              </For>
                            </li>
                          )}
                        </For>
                      </ul>
                      <For each={value.turns}>
                        {(turn) => (
                          <div data-slot="delegation-turn">
                            <span>
                              {ctx.t("session.collaboration.dispatch", {
                                seq: turn.seq,
                                kind: ctx.t(`session.collaboration.kind.${turn.kind}`),
                                status: ctx.t(`session.collaboration.status.${turn.status}`),
                              })}
                            </span>
                            <Collapsible variant="ghost" data-slot="task-disclosure">
                              <Collapsible.Trigger type="button">
                                <Collapsible.Arrow />
                                {ctx.t("session.collaboration.details")}
                              </Collapsible.Trigger>
                              <Collapsible.Content>
                                <code>{turn.id}</code>
                              </Collapsible.Content>
                            </Collapsible>
                            <Show when={turn.promptSummary}>{(summary) => <p>{summary()}</p>}</Show>
                          </div>
                        )}
                      </For>
                      <div data-slot="task-form-actions">
                        <Show when={value.delegation.status === "running"}>
                          <Button
                            type="button"
                            size="small"
                            variant="ghost"
                            disabled={!connected() || !!controlPending()}
                            onClick={() => void control({ action: "interrupt", value })}
                          >
                            {ctx.t("session.collaboration.interrupt")}
                          </Button>
                        </Show>
                        <Show when={value.delegation.status === "recovery_required"}>
                          <Button
                            type="button"
                            size="small"
                            variant="ghost"
                            disabled={!connected() || !!controlPending()}
                            onClick={() => void control({ action: "reconcile", value })}
                          >
                            {ctx.t("session.collaboration.reconcile")}
                          </Button>
                        </Show>
                        <Show when={!["archived", "completed", "cancelled"].includes(value.delegation.status)}>
                          <Button
                            type="button"
                            size="small"
                            variant="ghost"
                            disabled={!connected() || !!controlPending()}
                            onClick={() => void control({ action: "close", value })}
                          >
                            {ctx.t("session.collaboration.close")}
                          </Button>
                        </Show>
                      </div>
                    </article>
                  )}
                </For>
              )}
            </Show>
          </Collapsible.Content>
        </Collapsible>
      </Show>
      <Show when={props.server.data.session.message.more(targetID())}>
        <div data-slot="collaboration-history">
          <p data-slot="task-progress">{ctx.t("session.collaboration.history")}</p>
          <Button
            type="button"
            size="small"
            variant="ghost"
            disabled={!connected() || props.server.data.session.message.loading(targetID())}
            onClick={() => void loadHistory()}
          >
            {ctx.t("session.collaboration.loadHistory")}
          </Button>
        </div>
      </Show>
      <Show when={!props.childrenOnly}>
        <div data-slot="session-content-sources">
          <Button
            type="button"
            size="small"
            variant="ghost"
            disabled={!ctx.stores.views(props.session).ready()}
            onClick={() =>
              ctx.dialogs.open((dialog) => (
                <Dialog>
                  <DialogHeader>
                    <DialogTitleGroup
                      title={ctx.t("session.content.openSessions")}
                      description={ctx.t("session.content.openSessionsHint")}
                    />
                  </DialogHeader>
                  <DialogBody>
                    <List
                      class="flex-1 px-3 min-h-0 [&_[data-slot=list-scroll]]:flex-1 [&_[data-slot=list-scroll]]:min-h-0"
                      search={{ placeholder: ctx.t("common.search.placeholder"), autofocus: true }}
                      items={openRoots().map((session) => ({
                        session,
                        title: session.server.data.session.get(session.id)?.title ?? session.id,
                        server: session.server.name,
                      }))}
                      key={(item) => item.session.key}
                      filterKeys={["title", "server", "session.id"]}
                      groupBy={(item) => item.server}
                      emptyMessage={openRoots().length ? undefined : ctx.t("session.content.empty")}
                      onSelect={(item) => {
                        if (!item) return
                        dialog.close()
                        props.openSession({
                          source: props.session,
                          target: ctx.sessions.target({ server: item.session.server, sessionID: item.session.id }),
                          interaction:
                            ctx.stores
                              .views(props.session)
                              .value?.targets.find(
                                (binding) =>
                                  binding.serverID === item.session.server.id && binding.sessionID === item.session.id,
                              )?.interaction ??
                            (item.session.server.data.session.get(item.session.id)?.parentID
                              ? "readonly"
                              : "interactive"),
                        })
                      }}
                    >
                      {(item) => <span class="min-w-0 flex-1 truncate text-start font-normal">{item.title}</span>}
                    </List>
                  </DialogBody>
                </Dialog>
              ))
            }
          >
            {ctx.t("session.content.attach")}
          </Button>
          <Show when={!ctx.stores.views(props.session).ready()}>
            <p data-slot="task-progress" role="status">
              {ctx.t("session.content.loading")}
            </p>
          </Show>
        </div>
      </Show>
    </section>
  )
}

function stageRows<T>(
  items: readonly T[],
  id: (item: T) => string,
  parent: (item: T) => string | undefined,
  root?: string,
) {
  const byParent = new Map<string | undefined, T[]>()
  const known = new Set(items.map(id))

  if (root) known.add(root)

  for (const item of items) {
    const owner = parent(item)
    const key = owner && known.has(owner) ? owner : undefined
    const siblings = byParent.get(key)

    if (siblings) siblings.push(item)

    if (!siblings) byParent.set(key, [item])
  }

  const rows: { item: T; depth: number }[] = []
  const visited = new Set(root ? [root] : [])

  const visit = (item: T, depth: number) => {
    const key = id(item)

    if (visited.has(key)) return
    visited.add(key)
    rows.push({ item, depth })

    for (const child of byParent.get(key) ?? []) visit(child, depth + 1)
  }

  for (const item of byParent.get(root) ?? []) visit(item, 0)

  // Retained tasks with missing or invalid parent links stay visible without a fabricated edge.
  if (root === undefined) for (const item of items) visit(item, 0)

  return rows
}

function operationTerminal(operation: SessionTaskOperationInfo | undefined) {
  return (
    !!operation &&
    (operation.phase === "settled" ||
      operation.phase === "failed" ||
      operation.phase === "cancelled" ||
      operation.phase === "blocked" ||
      operation.phase === "superseded")
  )
}

function operationProgressSteps(operation: SessionTaskOperationInfo) {
  const steps = ["approval", "prepare", "admitted", "running", "settled"] as const
  const reached = operationStepIndex(operation)

  return steps.map((key, index) => ({ key, state: operationStepState(index, reached, operation.phase) }))
}

function operationStepIndex(operation: SessionTaskOperationInfo) {
  const phase = operation.phase

  if (phase === "settled") return 4

  if (phase === "running") return 3

  if (phase === "admitted") return 2

  if (phase === "created" || phase === "prepared") return 1

  if (phase === "waiting" || phase === "reserved" || phase === "permission_pending") return 0

  // An operation that stopped early keeps the furthest step its durable record proves.
  if (operation.admission) return 3

  if (operation.prepared || operation.targetSessionID) return 1

  return 0
}

function operationStepState(index: number, reached: number, phase: SessionTaskOperationInfo["phase"]) {
  if (phase === "settled" || index < reached) return "done"

  if (index > reached) return "pending"

  if (phase === "cancelled" || phase === "superseded") return "stopped"

  if (phase === "failed" || phase === "blocked" || phase === "recovery_required") return "error"

  return "active"
}

function monitorOperation(node: MonitorNode) {
  return node.kind === "delegation" ? undefined : node.operation
}

function monitorTone(node: MonitorNode) {
  if (node.kind === "task") {
    if (node.task.status === "completed") return "completed"

    if (node.task.status === "in_progress") return "running"

    if (node.task.status === "failed") return "failed"

    if (node.task.status === "cancelled") return "cancelled"

    return "waiting"
  }

  if (node.kind === "operation") {
    if (node.operation.phase === "settled") return "ready"

    if (node.operation.phase === "running") return "running"

    if (node.operation.phase === "failed") return "failed"

    if (["cancelled", "superseded"].includes(node.operation.phase)) return "cancelled"

    if (["permission_pending", "blocked", "recovery_required"].includes(node.operation.phase)) return "attention"

    return "waiting"
  }

  if (node.delegation.delegation.status === "completed") return "completed"

  if (node.delegation.delegation.status === "running") return "running"

  if (node.delegation.delegation.status === "failed") return "failed"

  if (["cancelled", "archived"].includes(node.delegation.delegation.status)) return "cancelled"

  if (["waiting_review", "changes_requested", "recovery_required"].includes(node.delegation.delegation.status))
    return "attention"

  return "waiting"
}

function formatSubagentPreview(text: string) {
  return text
    .replace(/^\|[-:\s|]+\|$/gm, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, " · ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/^·\s*/, "")
    .trim()
}

export default DelegationPanel
