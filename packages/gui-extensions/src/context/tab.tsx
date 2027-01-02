import { createMemo, createSignal, createUniqueId, on, onCleanup, For, Show, type Accessor, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { Dynamic } from "solid-js/web"
import { checksum } from "@omnixa/util/encode"
import { Icon } from "@omnixa/ui/icon"
import { Button } from "@omnixa/ui/button"
import { Collapsible } from "@omnixa/ui/collapsible"
import { Accordion } from "@omnixa/ui/accordion"
import { StickyAccordionHeader } from "@omnixa/ui/sticky-accordion-header"
import { ScrollView } from "@omnixa/ui/scroll-view"
import { showToast } from "@omnixa/ui/toast"
import { useI18n } from "@omnixa/ui/context/i18n"
import { useFileComponent } from "@omnixa/ui/context/file"
import { Markdown } from "@omnixa/session-ui/markdown"
import type { SessionMessageInfo, SessionInstanceToolSummary } from "@omnixa/client/promise"
import type { InputCategoryKey } from "@omnixa/schema/session-attempt"
import { TokenUsage } from "@omnixa/schema/token-usage"
import { createKeyed, createVisitState, useExtension, usePanel, type MountedSession, type SessionScreen } from "../sdk"
import { catalogModel, syncCatalog } from "./catalog"
import { SessionStatsCharts } from "./charts"
import { categoryGroup, sumTokens, type ContextGroup } from "./composition"
import { ContextTreemap, type ContextHighlight } from "./treemap"
import { ContextTimeline } from "./timeline"
import { fetchSessionExport, sessionExportFilename } from "./export"
import { createSessionContextFormatter } from "./format"
import { breakdownMatchesCurrent, isDescendantSession, sessionContextUsage, sessionWindowMetrics } from "./usage"

const CATEGORY_ORDER: readonly InputCategoryKey[] = [
  "messages",
  "system",
  "builtinTools",
  "skills",
  "rules",
  "subagents",
  "plugins",
  "mcpTools",
  "other",
]

const isExpandableCategory = (key: InputCategoryKey) => key !== "other"

const CATEGORY_ICONS = {
  messages: "speech-bubble",
  system: "sliders",
  builtinTools: "code",
  skills: "graduation-cap",
  rules: "bullet-list",
  subagents: "subagent",
  plugins: "extensions",
  mcpTools: "mcp",
  other: "outline-dots",
} as const

export type ContextFocusRequest = {
  readonly sessionID: string
  readonly category: InputCategoryKey
  readonly seq: number
}

function Stat(props: { label: string; value: JSX.Element }) {
  return (
    <div class="flex min-w-0 flex-col gap-1">
      <div class="text-12-regular text-v2-text-text-muted">{props.label}</div>
      <div class="min-w-0 break-words text-13-medium text-text-strong tabular-nums">{props.value}</div>
    </div>
  )
}

function RawMessageContent(props: { message: SessionMessageInfo; onRendered: () => void }) {
  const fileComponent = useFileComponent()

  const file = createMemo(() => {
    const contents = JSON.stringify(props.message, null, 2)

    return {
      name: `${props.message.type}-${props.message.id}.json`,
      contents,
      cacheKey: checksum(contents),
    }
  })

  return (
    <Dynamic
      component={fileComponent}
      mode="text"
      file={file()}
      overflow="wrap"
      class="select-text"
      onRendered={() => requestAnimationFrame(props.onRendered)}
    />
  )
}

function RawMessage(props: {
  message: SessionMessageInfo
  onRendered: () => void
  time: (value: number | undefined) => string
}) {
  return (
    <Accordion.Item value={props.message.id}>
      <StickyAccordionHeader>
        <Accordion.Trigger>
          <div class="flex items-center justify-between gap-2 w-full">
            <div class="min-w-0 truncate">
              {props.message.type} <span class="text-text-base">• {props.message.id}</span>
            </div>
            <div class="flex items-center gap-3">
              <div class="shrink-0 text-12-regular text-text-weak">{props.time(props.message.time.created)}</div>
              <Icon name="chevron-grabber-vertical" size="small" class="shrink-0 text-text-weak" />
            </div>
          </div>
        </Accordion.Trigger>
      </StickyAccordionHeader>
      <Accordion.Content class="bg-background-base">
        <div class="p-3">
          <RawMessageContent message={props.message} onRendered={props.onRendered} />
        </div>
      </Accordion.Content>
    </Accordion.Item>
  )
}

const emptyMessages: SessionMessageInfo[] = []

type ChildMemberView = {
  readonly id: string
  readonly title: string
  readonly role?: string
  readonly agent?: string
  readonly directory?: string
  readonly running: boolean
  readonly windowTotal?: number
  readonly windowLastInput?: number
  readonly recordedTokens?: number
  readonly cost?: number
  readonly unknownPrice?: number
  readonly missingUsage?: number
}

function formatDurationMs(ms: number | undefined, formatNumber: (value: number | null | undefined) => string) {
  if (ms === undefined) return "—"

  if (ms < 1000) return `${formatNumber(ms)} ms`

  return `${formatNumber(Math.round((ms / 1000) * 100) / 100)} s`
}

export default function SessionContextTab(props: {
  session: MountedSession
  screen?: SessionScreen
  focusCategory?: Accessor<ContextFocusRequest | undefined>
}) {
  const ctx = useExtension()
  const layout = ctx.layout
  const system = ctx.system
  const i18n = useI18n()
  const data = () => props.session.server.data
  const panel = usePanel()
  const baseId = createUniqueId()

  const [view, setView] = createSignal<"composition" | "stats">("composition")
  const [expanded, selectCategory] = createVisitState<InputCategoryKey | undefined>(undefined)
  const [highlighted, setHighlighted] = createVisitState<ContextHighlight | undefined>(undefined)
  const [groups, setGroups] = createVisitState({ session: true, setup: true })

  const setExpanded = (key: InputCategoryKey | undefined) => {
    setHighlighted(undefined)
    selectCategory(key)

    if (key !== undefined && !groups()[categoryGroup(key)]) setGroups({ ...groups(), [categoryGroup(key)]: true })
  }

  const [metrics, setMetrics] = createStore<{
    owner: symbol | undefined
    read: symbol | undefined
    error: string
    loading: boolean
    step: SessionMessageInfo | undefined
    stepOwner: symbol | undefined
    stepRead: symbol | undefined
    stepError: { owner: symbol | undefined; message: string }
    compactOwner: symbol | undefined
    compactQueued: boolean
    compactError: string
    childOwner: symbol | undefined
    childID: string | undefined
    childRead: symbol | undefined
    childLoading: boolean
    childError: string
    childData: readonly SessionInstanceToolSummary[] | undefined
  }>({
    owner: undefined,
    read: undefined,
    error: "",
    loading: false,
    step: undefined,
    stepOwner: undefined,
    stepRead: undefined,
    stepError: { owner: undefined, message: "" },
    compactOwner: undefined,
    compactQueued: false,
    compactError: "",
    childOwner: undefined,
    childID: undefined,
    childRead: undefined,
    childLoading: false,
    childError: "",
    childData: undefined,
  })

  const metricOwner = createMemo(
    () =>
      panel.visible() && props.session.server.connected && props.session.id
        ? {
            key: Symbol(),
            client: props.session.server.client,
            data: data(),
            id: props.session.id,
            directory: props.session.directory,
          }
        : undefined,
    undefined,
    {
      equals: (a, b) =>
        a?.id === b?.id && a?.client === b?.client && a?.data === b?.data && a?.directory === b?.directory,
    },
  )

  const cache = () => (props.session.id ? data().session.cache.get(props.session.id) : undefined)
  const meta = () => (props.session.id ? data().session.meta.get(props.session.id) : undefined)

  const current = (owner: NonNullable<ReturnType<typeof metricOwner>>) =>
    !ctx.signal.aborted &&
    metricOwner() === owner &&
    panel.visible() &&
    props.session.server.connected &&
    props.session.server.client === owner.client &&
    data() === owner.data &&
    props.session.id === owner.id &&
    props.session.directory === owner.directory

  const readMetrics = async () => {
    const owner = metricOwner()

    if (!owner) return
    const read = Symbol()
    setMetrics({ owner: owner.key, read, loading: true, error: "" })

    try {
      owner.data.session.cache.invalidate(owner.id)
      owner.data.session.meta.invalidate(owner.id)
      await Promise.all([owner.data.session.cache.sync(owner.id), owner.data.session.meta.sync(owner.id)])

      if (current(owner) && metrics.read === read) setMetrics("error", "")
    } catch (error) {
      if (current(owner) && metrics.read === read)
        setMetrics("error", error instanceof Error ? error.message : ctx.t("recorded.readFailed"))
    } finally {
      if (current(owner) && metrics.read === read) setMetrics("loading", false)
    }
  }

  // Fetch only while the Context panel is visible, and coalesce lifecycle events into one refresh.
  createKeyed(metricOwner, (owner) => {
    if (!owner) return
    let active = true
    let scheduled = false

    const scheduleRefresh = () => {
      if (!active || scheduled) return
      scheduled = true
      queueMicrotask(() => {
        scheduled = false

        if (!active || !current(owner)) return
        void readMetrics()
      })
    }

    void readMetrics()

    const unsubs = [
      owner.data.on("session.step.ended", (event) => {
        if (event.data.sessionID === owner.id) scheduleRefresh()
      }),
      owner.data.on("session.attempt.ended", (event) => {
        if (event.data.sessionID === owner.id && event.data.terminal.status !== "completed") scheduleRefresh()
      }),
      owner.data.on("session.step.failed", (event) => {
        if (event.data.sessionID === owner.id) scheduleRefresh()
      }),
      owner.data.on("session.compaction.ended", (event) => {
        if (event.data.sessionID === owner.id) {
          if (metrics.compactOwner === owner.key) setMetrics({ compactQueued: false, compactError: "" })
          scheduleRefresh()
        }
      }),
      owner.data.on("session.revert.committed", (event) => {
        if (event.data.sessionID === owner.id) scheduleRefresh()
      }),
    ]

    onCleanup(() => {
      active = false
      unsubs.forEach((off) => off())
    })
  })

  // Apply external category focus requests (e.g. from footer active-subagents pill).
  const focusRequest = createMemo(() => props.focusCategory?.())
  createKeyed(focusRequest, (req) => {
    if (!req || req.sessionID !== props.session.id) return
    setView("composition")

    if (isExpandableCategory(req.category)) setExpanded(req.category)
  })

  // Drain remaining child session pages only when the Subagents row is expanded while visible.
  const subagentsDrainOwner = createMemo(() =>
    view() === "composition" && expanded() === "subagents" ? metricOwner() : undefined,
  )

  createKeyed(subagentsDrainOwner, (owner) => {
    if (!owner || owner.data.session.childrenComplete(owner.id)) return
    const controller = new AbortController()
    void owner.data.session.syncChildrenAll(owner.id, { signal: controller.signal }).catch(() => undefined)
    onCleanup(() => controller.abort())
  })

  const openStep = async (messageID: string) => {
    const owner = metricOwner()

    if (!owner) return
    const read = Symbol()
    setMetrics({ stepRead: read, stepError: { owner: owner.key, message: "" } })

    try {
      const message = await owner.client.session.message.get({ sessionID: owner.id, messageID })

      if (current(owner) && metrics.stepRead === read)
        setMetrics({ step: message, stepOwner: owner.key, stepError: { owner: owner.key, message: "" } })
    } catch (error) {
      if (current(owner) && metrics.stepRead === read)
        setMetrics("stepError", "message", error instanceof Error ? error.message : ctx.t("recorded.readFailed"))
    }
  }

  const toggleChildTools = async (child: ChildMemberView) => {
    const owner = metricOwner()

    if (!owner) return

    if (metrics.childOwner === owner.key && metrics.childID === child.id && !metrics.childLoading) {
      setMetrics({
        childOwner: undefined,
        childID: undefined,
        childRead: undefined,
        childLoading: false,
        childError: "",
        childData: undefined,
      })

      return
    }

    const read = Symbol()
    setMetrics({
      childOwner: owner.key,
      childID: child.id,
      childRead: read,
      childLoading: true,
      childError: "",
      childData: undefined,
    })

    try {
      const summaries = await owner.data.session.toolSummary(child.id, {
        directory: child.directory ?? owner.directory,
      })

      if (current(owner) && metrics.childRead === read && metrics.childID === child.id) {
        setMetrics({ childData: summaries, childError: "", childLoading: false })
      }
    } catch (error) {
      if (current(owner) && metrics.childRead === read && metrics.childID === child.id) {
        setMetrics({
          childError: error instanceof Error ? error.message : ctx.t("detail.toolsError"),
          childLoading: false,
        })
      }
    }
  }

  const info = createMemo(() => (props.session.id ? data().session.get(props.session.id) : undefined))

  const messages = createMemo(
    () => {
      const id = props.session.id

      if (!id) return emptyMessages

      return data().session.message.list(id)
    },
    emptyMessages,
    { equals: same },
  )

  const currentUsage = createMemo(() => sessionContextUsage(messages()))
  // Only sync the actual request's catalog while the panel is visible.
  syncCatalog(
    () => props.session,
    panel.visible,
    () => currentUsage()?.attempt,
  )

  const usd = createMemo(
    () =>
      new Intl.NumberFormat(i18n.locale(), {
        style: "currency",
        currency: "USD",
      }),
  )

  const context = createMemo(() => {
    const current = currentUsage()

    if (!current) return undefined
    const entry = catalogModel(props.session, current.model, current.attempt)
    const limit = entry?.model?.limit.context
    const metricsSummary = sessionWindowMetrics(current, limit)

    return {
      message: current.message,
      attempt: current.attempt,
      model: current.model,
      tokens: current.tokens,
      providerLabel: entry?.provider.name ?? current.model.providerID,
      modelLabel: entry?.model?.name ?? current.model.id,
      limit: metricsSummary.limit,
      input: current.tokens?.input,
      windowScope: current.windowScope,
      windowInput: current.windowInput,
      windowOutput: current.windowOutput,
      lastEffectiveInput: current.lastEffectiveInput,
      billedTotal: current.billedTotal,
      total: current.total,
      usage: metricsSummary.percent,
      ratio: metricsSummary.ratio,
      remaining: metricsSummary.remaining,
      canCompactAt80: metricsSummary.canCompactAt80,
      reuseRate: current.reuseRate,
    }
  })

  const breakdown = createMemo(() => cache()?.breakdown)
  const telemetry = createMemo(() => cache()?.telemetry)

  const matchedBreakdown = createMemo<ReturnType<typeof breakdown>>(() => {
    const usage = context()
    const result = breakdown()

    if (!result || !breakdownMatchesCurrent(usage, result)) return undefined

    // Older servers can mark pre-hook estimates as calibrated even when the dispatched input was replaced.
    if (!usage?.attempt?.observations.some((obs) => obs.requestBodyModified && !obs.requestBodyPreservesInput))
      return result

    const input =
      result.window.scope === "single-iteration" && result.window.inputMeasured ? result.window.inputTokens : undefined

    return {
      ...result,
      rawEstimatedTotal: undefined,
      calibration: input === undefined ? "unavailable" : "calibrated-partial",
      categories:
        input === undefined
          ? []
          : [{ category: "other", calibratedTokens: input, share: input > 0 ? 100 : undefined, itemCount: 0 }],
    }
  })

  const provenTotal = createMemo(() => {
    const currentUsage = context()

    if (currentUsage?.attempt && currentUsage.attempt.terminal === undefined) return undefined
    const matched = matchedBreakdown()

    if (matched && matched.status !== "running" && matched.window.totalTokens !== undefined) {
      return matched.window.totalTokens
    }

    return currentUsage?.total
  })

  const windowLimit = createMemo(() => context()?.limit)

  const windowSummary = createMemo(() => {
    const total = provenTotal()
    const limit = windowLimit()
    const ratio = total !== undefined && limit !== undefined && limit > 0 ? total / limit : undefined
    const matched = matchedBreakdown()

    return {
      total,
      limit,
      ratio,
      percent: ratio !== undefined ? Math.round(ratio * 100) : null,
      remaining: total !== undefined && limit !== undefined ? Math.max(0, limit - total) : undefined,
      canCompactAt80: ratio !== undefined && ratio >= 0.8,
      lastEffectiveInput: matched?.window.lastEffectiveInputTokens ?? context()?.lastEffectiveInput,
      billedTotal: matched?.billed?.total ?? context()?.billedTotal,
    }
  })

  const calibrationLabel = createMemo(() => {
    const status = matchedBreakdown()?.calibration

    if (status === "calibrated") return ctx.t("composition.calibration.calibrated")

    if (status === "calibrated-partial") return ctx.t("composition.calibration.partial")

    if (status === "estimated-uncalibrated") return ctx.t("composition.calibration.estimated")

    if (status === "unattributed-total") return ctx.t("composition.calibration.uncalibrated")

    if (provenTotal() === undefined) return ctx.t("composition.calibration.unproven")

    return ctx.t("composition.calibration.calibrated")
  })

  const categoryRows = createMemo(() => {
    const matched = matchedBreakdown()
    const byKey = new Map((matched?.categories ?? []).map((item) => [item.category, item]))

    return CATEGORY_ORDER.map((key) => {
      const entry = byKey.get(key)

      const tokens =
        matched?.calibration === "estimated-uncalibrated" ? entry?.estimatedTokens : entry?.calibratedTokens

      return {
        key,
        expandable: isExpandableCategory(key),
        color: `var(--ctx-cat-${key})`,
        icon: CATEGORY_ICONS[key],
        tokens,
        estimatedTokens: entry?.estimatedTokens,
        itemCount: tokens === undefined ? 0 : (entry?.itemCount ?? 0),
        items: tokens === undefined ? [] : (entry?.items ?? []),
        truncated: tokens !== undefined && entry?.truncated === true,
      }
    })
  })

  const usedTotal = createMemo(() => sumTokens(categoryRows()))

  const groupedRows = createMemo(() => ({
    session: categoryRows().filter((row) => categoryGroup(row.key) === "session"),
    setup: categoryRows().filter((row) => categoryGroup(row.key) === "setup"),
  }))

  const familyComplete = createMemo(() => (props.session.id ? data().session.familyComplete(props.session.id) : false))

  const childMembers = createMemo<readonly ChildMemberView[]>(() => {
    const currentID = props.session.id

    if (!currentID) return []
    const isChildPage = info()?.parentID !== undefined
    const seen = new Map<string, ChildMemberView>()

    for (const attached of meta()?.sessions ?? []) {
      if (attached.sessionID === currentID) continue
      const cached = data().session.get(attached.sessionID)
      const parentID = attached.parentID ?? cached?.parentID

      // Never list top-level roots, parents, or sibling workers as children of the viewed session.
      if (!parentID) continue

      if (isChildPage && parentID !== currentID && !isDescendantSession(data(), attached.sessionID, currentID)) continue

      seen.set(attached.sessionID, {
        id: attached.sessionID,
        title: attached.title ?? cached?.title ?? attached.sessionID,
        role: attached.role,
        agent: attached.agent ?? cached?.agent,
        directory: cached?.location.directory,
        running: data().session.status(attached.sessionID) === "running",
        windowTotal: attached.latestWindow?.totalTokens,
        windowLastInput: attached.latestWindow?.lastEffectiveInputTokens,
        recordedTokens: attached.recordedTokensTotal ?? attached.tokensUsed,
        cost: attached.cost ?? cached?.cost,
        unknownPrice: attached.unknownPriceAttempts ?? cached?.unknownPriceAttempts,
        missingUsage: attached.missingUsageAttempts ?? cached?.missingUsageAttempts,
      })
    }

    for (const memberID of data().session.family(currentID)) {
      if (memberID === currentID || seen.has(memberID)) continue
      const session = data().session.get(memberID)

      if (!session?.parentID) continue

      if (session.parentID !== currentID && !isDescendantSession(data(), memberID, currentID)) continue

      const recordedTokens = session.tokens ? TokenUsage.total(session.tokens) : undefined
      seen.set(memberID, {
        id: memberID,
        title: session.title ?? memberID,
        agent: session.agent,
        directory: session.location.directory,
        running: data().session.status(memberID) === "running",
        recordedTokens,
        cost: session.cost,
        unknownPrice: session.unknownPriceAttempts,
        missingUsage: session.missingUsageAttempts,
      })
    }

    return [...seen.values()]
  })

  const compactAction = () => props.screen?.composer.compact

  const compactPending = createMemo(() => {
    const id = props.session.id

    if (!id) return false

    return compactAction()?.pending(id) === true
  })

  const compactAvailable = createMemo(() => {
    const id = props.session.id

    if (!id) return false

    return compactAction()?.available(id) === true
  })

  const showCompactButton = createMemo(() => windowSummary().canCompactAt80 && compactAction() !== undefined)

  const handleCompact = async () => {
    const owner = metricOwner()
    const action = compactAction()

    if (!owner || !action || !windowSummary().canCompactAt80 || !action.available(owner.id)) return
    setMetrics({ compactOwner: owner.key, compactError: "", compactQueued: false })

    try {
      await action.run(owner.id)

      if (current(owner)) setMetrics({ compactOwner: owner.key, compactQueued: true, compactError: "" })
    } catch (error) {
      if (current(owner)) {
        setMetrics({
          compactOwner: owner.key,
          compactQueued: false,
          compactError: error instanceof Error ? error.message : ctx.t("compact.failed"),
        })
      }
    }
  }

  const formatter = createMemo(() => createSessionContextFormatter(i18n.locale()))
  const formatNumber = (value: number | null | undefined) => formatter().number(value)
  const formatPercent = (value: number | null | undefined) => formatter().percent(value)

  const cost = createMemo(() => {
    const value = info()?.cost

    return value === undefined ? "—" : usd().format(value)
  })

  const cumulativeTokens = createMemo(() => {
    const tokens = info()?.tokens

    return tokens ? TokenUsage.total(tokens) : undefined
  })

  const counts = createMemo(() => {
    const all = messages()
    const user = all.reduce((count, message) => count + (message.type === "user" ? 1 : 0), 0)
    const assistant = all.reduce((count, message) => count + (message.type === "assistant" ? 1 : 0), 0)

    return {
      all: all.length,
      user,
      assistant,
    }
  })

  const systemPrompt = createMemo(
    () =>
      messages()
        .findLast((message) => message.type === "system")
        ?.text.trim() || undefined,
  )

  const providerLabel = createMemo(() => context()?.providerLabel ?? "—")
  const modelLabel = createMemo(() => context()?.modelLabel ?? "—")

  const requestStats = [
    { label: "stats.totalTokens", value: () => formatter().number(context()?.total) },
    { label: "stats.limit", value: () => formatter().number(context()?.limit) },
    { label: "stats.usage", value: () => formatter().percent(context()?.usage) },
    { label: "stats.remainingTokens", value: () => formatter().number(context()?.remaining) },
    { label: "stats.inputTokens", value: () => formatter().number(context()?.input) },
    { label: "stats.outputTokens", value: () => formatter().number(context()?.tokens?.output) },
    { label: "stats.reasoningTokens", value: () => formatter().number(context()?.tokens?.reasoning) },
    { label: "stats.cacheReadTokens", value: () => formatter().number(context()?.tokens?.cache.read) },
    { label: "stats.cacheWriteTokens", value: () => formatter().number(context()?.tokens?.cache.write) },
    { label: "stats.provider", value: providerLabel },
    { label: "stats.model", value: modelLabel },
  ]

  const cumulativeStats = [
    { label: "stats.totalTokens", value: () => formatter().number(cumulativeTokens()) },
    { label: "stats.inputTokens", value: () => formatter().number(info()?.tokens?.input) },
    { label: "stats.outputTokens", value: () => formatter().number(info()?.tokens?.output) },
    { label: "stats.reasoningTokens", value: () => formatter().number(info()?.tokens?.reasoning) },
    { label: "stats.cacheReadTokens", value: () => formatter().number(info()?.tokens?.cache.read) },
    { label: "stats.cacheWriteTokens", value: () => formatter().number(info()?.tokens?.cache.write) },
    { label: "stats.totalCost", value: cost },
    {
      label: "stats.missingUsageAttempts",
      value: () => formatter().number(info()?.missingUsageAttempts),
    },
  ]

  const stats = [
    { label: "stats.session", value: () => info()?.title ?? (props.session.id || "—") },
    { label: "stats.messages", value: () => counts().all.toLocaleString(i18n.locale()) },
    { label: "stats.userMessages", value: () => counts().user.toLocaleString(i18n.locale()) },
    { label: "stats.assistantMessages", value: () => counts().assistant.toLocaleString(i18n.locale()) },
    { label: "stats.sessionCreated", value: () => formatter().time(info()?.time.created) },
    { label: "stats.lastActivity", value: () => formatter().time(context()?.message.time.created) },
  ] satisfies { label: string; value: () => JSX.Element }[]

  const exportSession = async () => {
    const sessionID = props.session.id

    if (!sessionID) return

    try {
      const exported = await fetchSessionExport({
        sessionID,
        api: props.session.server.client,
      })

      const filename = sessionExportFilename(exported.info)

      if (!(await system.save({ name: filename, content: JSON.stringify(exported, null, 2) }))) return
      showToast({
        variant: "success",
        icon: () => <Icon name="circle-check" />,
        title: ctx.t("export.success.title"),
        description: ctx.t("export.success.description", { filename }),
      })
    } catch (err) {
      showToast({
        variant: "error",
        title: ctx.t("export.failed.title"),
        description: err instanceof Error ? err.message : ctx.t("export.failed.description"),
      })
    }
  }

  let scroll: HTMLDivElement | undefined
  let frame: number | undefined
  let pending: { x: number; y: number } | undefined

  const restoreScroll = () => {
    const el = scroll

    if (!el) return

    const s = layout.scroll.get(props.session, "context")

    if (!s) return

    if (el.scrollTop !== s.y) el.scrollTop = s.y

    if (el.scrollLeft !== s.x) el.scrollLeft = s.x
  }

  const handleScroll = (event: Event & { currentTarget: HTMLDivElement }) => {
    pending = {
      x: event.currentTarget.scrollLeft,
      y: event.currentTarget.scrollTop,
    }

    if (frame !== undefined) return

    frame = requestAnimationFrame(() => {
      frame = undefined

      const next = pending
      pending = undefined

      if (!next) return

      layout.scroll.set(props.session, "context", next)
    })
  }

  createKeyed(
    createMemo(on(messages, (list) => list, { defer: true })),
    () => void requestAnimationFrame(restoreScroll),
  )

  onCleanup(() => {
    if (frame === undefined) return
    cancelAnimationFrame(frame)
  })

  const handleTabKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    event.preventDefault()
    setView((currentView) => (currentView === "composition" ? "stats" : "composition"))
  }

  const toggleCategory = (key: InputCategoryKey) => {
    if (!isExpandableCategory(key)) return
    setExpanded(expanded() === key ? undefined : key)
  }

  const closeCategory = (key: InputCategoryKey) => {
    setExpanded(undefined)
    const target = document.getElementById(baseId + "-tile-" + key) ?? document.getElementById(baseId + "-row-" + key)
    target?.focus()
  }

  const changeGroup = (group: ContextGroup, open: boolean) => {
    setGroups({ ...groups(), [group]: open })
    const key = expanded()

    if (!open && key && categoryGroup(key) === group) setExpanded(undefined)
  }

  const compositionTabId = `${baseId}-tab-composition`
  const statsTabId = `${baseId}-tab-stats`
  const compositionPanelId = `${baseId}-panel-composition`
  const statsPanelId = `${baseId}-panel-stats`

  return (
    <ScrollView
      class="@container h-full"
      viewportRef={(el) => {
        scroll = el
        restoreScroll()
      }}
      onScroll={handleScroll}
    >
      <div
        data-component="session-context"
        data-slot="session-usage-content"
        class="px-4 pt-4 pb-6 flex flex-col gap-6 md:px-6 md:pb-10"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div role="tablist" aria-label={ctx.t("view.label")} data-slot="context-tablist" onKeyDown={handleTabKeyDown}>
            <button
              id={compositionTabId}
              type="button"
              role="tab"
              data-slot="context-tab"
              aria-selected={view() === "composition"}
              aria-controls={compositionPanelId}
              tabIndex={view() === "composition" ? 0 : -1}
              onClick={() => setView("composition")}
            >
              {ctx.t("view.composition")}
            </button>
            <button
              id={statsTabId}
              type="button"
              role="tab"
              data-slot="context-tab"
              aria-selected={view() === "stats"}
              aria-controls={statsPanelId}
              tabIndex={view() === "stats" ? 0 : -1}
              onClick={() => setView("stats")}
            >
              {ctx.t("view.stats")}
            </button>
          </div>
          <Show when={!props.session.server.connected}>
            <span class="text-12-regular text-v2-text-text-muted">{ctx.t("detail.disconnected")}</span>
          </Show>
        </div>

        <Show when={view() === "composition"}>
          <div
            id={compositionPanelId}
            role="tabpanel"
            aria-labelledby={compositionTabId}
            onKeyDown={(event) => {
              const key = expanded()

              if (!key || event.key !== "Escape" || event.defaultPrevented) return
              event.preventDefault()
              event.stopPropagation()
              closeCategory(key)
            }}
            class="flex min-w-0 flex-col gap-6"
          >
            <section aria-label={ctx.t("composition.title")} class="flex min-w-0 flex-col gap-3">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div class="flex min-w-0 flex-col gap-0.5">
                  <h3 class="text-13-medium text-text-strong">
                    {windowSummary().total !== undefined
                      ? ctx.t("composition.provenWindow")
                      : ctx.t("composition.unprovenWindow")}
                  </h3>
                  <div class="text-12-regular text-v2-text-text-muted">{calibrationLabel()}</div>
                </div>
                <div class="text-end tabular-nums">
                  <Show
                    when={windowSummary().total !== undefined}
                    fallback={
                      <div class="text-13-medium text-text-strong">
                        <Show when={windowSummary().lastEffectiveInput !== undefined} fallback="—">
                          {ctx.t("composition.multiIterationInput")}:{" "}
                          {formatter().number(windowSummary().lastEffectiveInput)}
                        </Show>
                      </div>
                    }
                  >
                    <div class="text-13-medium text-text-strong">
                      {formatter().number(windowSummary().total)}
                      <Show when={windowSummary().limit !== undefined}>
                        {" / "}
                        {formatter().number(windowSummary().limit)}
                      </Show>
                      <Show when={windowSummary().percent !== null}>
                        {" ("}
                        {formatter().percent(windowSummary().percent)}
                        {")"}
                      </Show>
                    </div>
                  </Show>
                  <Show when={windowSummary().billedTotal !== undefined && windowSummary().total === undefined}>
                    <div class="text-12-regular text-v2-text-text-muted">
                      {ctx.t("composition.billedTotal")}: {formatter().number(windowSummary().billedTotal)}
                    </div>
                  </Show>
                </div>
              </div>

              <Show when={showCompactButton()}>
                <div class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-weak-base bg-surface-base px-3 py-2">
                  <span class="text-12-regular text-text-base">{ctx.t("compact.thresholdNote")}</span>
                  <Button
                    type="button"
                    size="small"
                    variant="outline"
                    disabled={!compactAvailable()}
                    onClick={() => void handleCompact()}
                  >
                    {compactPending() ? ctx.t("compact.pending") : ctx.t("compact.action")}
                  </Button>
                </div>
              </Show>

              <Show when={metrics.compactOwner === metricOwner()?.key && metrics.compactQueued}>
                <p role="status" class="text-12-regular text-v2-text-text-muted">
                  {ctx.t("compact.queued")}
                </p>
              </Show>

              <Show when={metrics.compactOwner === metricOwner()?.key ? metrics.compactError : undefined}>
                {(err) => (
                  <p role="alert" class="text-12-regular text-text-critical-base">
                    {err()}
                  </p>
                )}
              </Show>

              <Show when={matchedBreakdown() || expanded()}>
                <ContextTreemap
                  baseId={baseId}
                  rows={categoryRows()}
                  total={usedTotal()}
                  expanded={expanded()}
                  highlighted={highlighted()}
                  onHighlight={setHighlighted}
                  onOpen={toggleCategory}
                  onClose={closeCategory}
                  format={formatter()}
                />
              </Show>

              <ContextTimeline attempts={telemetry()?.recentAttempts ?? []} format={formatter()} />

              <Show
                when={matchedBreakdown() || windowSummary().total !== undefined}
                fallback={<p class="text-12-regular text-v2-text-text-muted">{ctx.t("composition.empty")}</p>}
              >
                <div class="flex min-w-0 flex-col gap-3">
                  <For each={["session", "setup"] as const}>
                    {(group) => (
                      <Collapsible
                        open={groups()[group]}
                        onOpenChange={(open) => changeGroup(group, open)}
                        variant="ghost"
                      >
                        <Collapsible.Trigger data-slot="context-group-trigger">
                          <span>{ctx.t("composition.group." + group)}</span>
                          <span class="flex items-center gap-2">
                            <span class="text-12-regular text-v2-text-text-muted tabular-nums">
                              {formatter().number(sumTokens(groupedRows()[group]))}
                            </span>
                            <Icon name={groups()[group] ? "chevron-down" : "chevron-right"} size="small" />
                          </span>
                        </Collapsible.Trigger>
                        <Collapsible.Content class="flex min-w-0 flex-col gap-1">
                          <For each={groupedRows()[group]}>
                            {(row) => {
                              const panelId = `${baseId}-cat-${row.key}`
                              const isExpanded = () => row.expandable && expanded() === row.key
                              const isHighlighted = () => highlighted()?.key === row.key

                              const values = () => (
                                <span class="flex shrink-0 items-center gap-2 tabular-nums">
                                  <span class="text-text-strong">{formatter().number(row.tokens)}</span>
                                  <Show when={formatter().share(row.tokens, usedTotal())}>
                                    {(share) => <span class="context-share">{share()}</span>}
                                  </Show>
                                  <Show when={row.expandable}>
                                    <Icon
                                      name={isExpanded() ? "chevron-down" : "chevron-right"}
                                      size="small"
                                      class="text-text-weak"
                                    />
                                  </Show>
                                </span>
                              )

                              return (
                                <div
                                  data-slot="context-row"
                                  data-category={row.key}
                                  data-expanded={isExpanded() ? "true" : "false"}
                                  data-highlighted={isHighlighted() ? "true" : "false"}
                                  onMouseEnter={() => setHighlighted({ key: row.key })}
                                  onMouseLeave={() => setHighlighted(undefined)}
                                >
                                  <Show
                                    when={row.expandable}
                                    fallback={
                                      <div data-slot="context-row-static">
                                        <span class="flex min-w-0 items-center gap-2">
                                          <Icon name={row.icon} size="small" />
                                          <span class="truncate text-text-base">
                                            {ctx.t(`composition.category.${row.key}`)}
                                          </span>
                                        </span>
                                        {values()}
                                      </div>
                                    }
                                  >
                                    <button
                                      type="button"
                                      id={baseId + "-row-" + row.key}
                                      data-slot="context-row-trigger"
                                      onFocus={() => setHighlighted({ key: row.key })}
                                      onBlur={() => setHighlighted(undefined)}
                                      aria-expanded={isExpanded()}
                                      aria-controls={panelId}
                                      onClick={() => toggleCategory(row.key)}
                                    >
                                      <span class="flex min-w-0 items-center gap-2">
                                        <Icon name={row.icon} size="small" />
                                        <span class="truncate text-text-strong">
                                          {ctx.t(`composition.category.${row.key}`)}
                                        </span>
                                        <Show when={row.itemCount > 0}>
                                          <span class="text-12-regular text-v2-text-text-muted tabular-nums">
                                            ({row.itemCount})
                                          </span>
                                        </Show>
                                      </span>
                                      {values()}
                                    </button>
                                    <Show when={isExpanded()}>
                                      <div
                                        id={panelId}
                                        class="flex min-w-0 flex-col gap-3 px-3 pb-3 pt-1 text-12-regular"
                                      >
                                        <Show
                                          when={row.items.length > 0}
                                          fallback={
                                            <Show when={row.key !== "messages" && row.key !== "subagents"}>
                                              <p class="text-v2-text-text-muted">{ctx.t("composition.emptyDetails")}</p>
                                            </Show>
                                          }
                                        >
                                          <div class="flex flex-col gap-1">
                                            <Show when={row.key === "subagents"}>
                                              <div class="text-12-medium text-text-strong">
                                                {ctx.t("detail.parentSubagentSummary")}
                                              </div>
                                            </Show>
                                            <For each={row.items}>
                                              {(item, index) => (
                                                <div
                                                  data-slot="context-item"
                                                  data-highlighted={isHighlighted() && highlighted()?.item === index()}
                                                  data-dimmed={
                                                    isHighlighted() &&
                                                    highlighted()?.item !== undefined &&
                                                    highlighted()?.item !== index()
                                                  }
                                                  onMouseEnter={() => setHighlighted({ key: row.key, item: index() })}
                                                  onMouseLeave={() => setHighlighted({ key: row.key })}
                                                  class="flex items-center justify-between gap-2"
                                                >
                                                  <span class="min-w-0 truncate text-text-base">{item.label}</span>
                                                  <span class="shrink-0 tabular-nums text-v2-text-text-muted">
                                                    {formatter().number(item.estimatedTokens)}
                                                  </span>
                                                </div>
                                              )}
                                            </For>
                                            <Show when={row.truncated}>
                                              <p class="text-v2-text-text-muted">
                                                {ctx.t("composition.truncated", {
                                                  shown: row.items.length,
                                                  total: row.itemCount,
                                                })}
                                              </p>
                                            </Show>
                                          </div>
                                        </Show>

                                        <Show when={row.key === "messages"}>
                                          <div class="flex flex-col gap-2 border-t border-border-weak-base pt-2">
                                            <div class="text-12-medium text-text-strong">
                                              {ctx.t("detail.recordedActivity")}
                                            </div>
                                            <p class="text-v2-text-text-muted">
                                              {ctx.t("detail.recordedActivityScope")}
                                            </p>
                                            <Show
                                              when={(() => {
                                                const activity = telemetry()?.activity

                                                return activity &&
                                                  (activity.files.length > 0 || activity.commands.length > 0)
                                                  ? activity
                                                  : undefined
                                              })()}
                                              fallback={
                                                <p class="text-v2-text-text-muted">{ctx.t("detail.noActivity")}</p>
                                              }
                                            >
                                              {(activity) => (
                                                <>
                                                  <Show when={activity().files.length > 0}>
                                                    <div class="flex flex-col gap-1">
                                                      <div class="text-12-medium text-text-base">
                                                        {ctx.t("detail.files")}
                                                      </div>
                                                      <For each={activity().files}>
                                                        {(file) => (
                                                          <div class="flex items-center justify-between gap-2">
                                                            <span class="min-w-0 truncate text-text-base">
                                                              {file.path}
                                                            </span>
                                                            <span class="shrink-0 text-v2-text-text-muted">
                                                              {file.operations.join("/")} ({file.count})
                                                            </span>
                                                          </div>
                                                        )}
                                                      </For>
                                                    </div>
                                                  </Show>
                                                  <Show when={activity().commands.length > 0}>
                                                    <div class="flex flex-col gap-1">
                                                      <div class="text-12-medium text-text-base">
                                                        {ctx.t("detail.commands")}
                                                      </div>
                                                      <For each={activity().commands}>
                                                        {(cmd) => (
                                                          <div class="flex items-center justify-between gap-2">
                                                            <span class="min-w-0 truncate text-text-base">
                                                              {cmd.label}
                                                            </span>
                                                            <span class="shrink-0 tabular-nums text-v2-text-text-muted">
                                                              ×{cmd.count}
                                                            </span>
                                                          </div>
                                                        )}
                                                      </For>
                                                    </div>
                                                  </Show>
                                                </>
                                              )}
                                            </Show>
                                          </div>
                                        </Show>

                                        <Show when={row.key === "subagents"}>
                                          <div class="flex flex-col gap-2 border-t border-border-weak-base pt-2">
                                            <div class="flex items-center justify-between gap-2">
                                              <span class="text-12-medium text-text-strong">
                                                {ctx.t("detail.childSessions")}
                                              </span>
                                              <span class="text-12-regular text-v2-text-text-muted">
                                                {familyComplete()
                                                  ? ctx.t("detail.childComplete")
                                                  : ctx.t("detail.childDiscovered")}
                                              </span>
                                            </div>
                                            <p class="text-v2-text-text-muted">{ctx.t("detail.childSessionsScope")}</p>
                                            <Show
                                              when={childMembers().length > 0}
                                              fallback={
                                                <p class="text-v2-text-text-muted">{ctx.t("detail.noChildren")}</p>
                                              }
                                            >
                                              <div class="flex flex-col gap-2">
                                                <For each={childMembers()}>
                                                  {(child) => {
                                                    const toolsOpen = () =>
                                                      metrics.childOwner === metricOwner()?.key &&
                                                      metrics.childID === child.id

                                                    return (
                                                      <div class="flex flex-col gap-1.5 rounded-md border border-border-weak-base p-2">
                                                        <div class="flex flex-wrap items-center justify-between gap-2">
                                                          <div class="min-w-0 truncate font-medium text-text-strong">
                                                            {child.title}
                                                          </div>
                                                          <span class="text-12-regular text-v2-text-text-muted">
                                                            {child.running
                                                              ? ctx.t("detail.childRunning")
                                                              : ctx.t("detail.childIdle")}
                                                          </span>
                                                        </div>
                                                        <div class="flex flex-wrap gap-x-3 gap-y-1 text-v2-text-text-muted tabular-nums">
                                                          <Show when={child.role}>
                                                            <span>
                                                              {ctx.t("detail.childRole")}: {child.role}
                                                            </span>
                                                          </Show>
                                                          <Show when={child.agent}>
                                                            <span>
                                                              {ctx.t("detail.childAgent")}: {child.agent}
                                                            </span>
                                                          </Show>
                                                          <span>
                                                            {ctx.t("detail.childWindow")}:{" "}
                                                            {child.windowTotal !== undefined
                                                              ? formatter().number(child.windowTotal)
                                                              : child.windowLastInput !== undefined
                                                                ? `${ctx.t("composition.multiIterationInput")} ${formatter().number(child.windowLastInput)}`
                                                                : "—"}
                                                          </span>
                                                          <span>
                                                            {ctx.t("detail.childRecordedTokens")}:{" "}
                                                            {formatter().number(child.recordedTokens)}
                                                          </span>
                                                          <Show when={child.cost !== undefined}>
                                                            <span>
                                                              {ctx.t("detail.childCost")}:{" "}
                                                              {usd().format(child.cost ?? 0)}
                                                            </span>
                                                          </Show>
                                                        </div>
                                                        <div class="flex flex-wrap items-center gap-2">
                                                          <Button
                                                            type="button"
                                                            size="small"
                                                            variant="ghost"
                                                            onClick={() =>
                                                              ctx.sessions.open({
                                                                source: props.session,
                                                                sessionID: child.id,
                                                              })
                                                            }
                                                          >
                                                            {ctx.t("detail.openSession")}
                                                          </Button>
                                                          <Button
                                                            type="button"
                                                            size="small"
                                                            variant="ghost"
                                                            disabled={!metricOwner()}
                                                            onClick={() => void toggleChildTools(child)}
                                                          >
                                                            {toolsOpen()
                                                              ? ctx.t("detail.hideTools")
                                                              : ctx.t("detail.inspectTools")}
                                                          </Button>
                                                        </div>
                                                        <Show when={toolsOpen()}>
                                                          <div class="mt-1 flex flex-col gap-1 border-t border-border-weak-base pt-2">
                                                            <Show when={metrics.childLoading}>
                                                              <p class="text-v2-text-text-muted">
                                                                {ctx.t("detail.loadingTools")}
                                                              </p>
                                                            </Show>
                                                            <Show when={metrics.childError}>
                                                              {(err) => <p role="alert">{err()}</p>}
                                                            </Show>
                                                            <Show when={!metrics.childLoading && !metrics.childError}>
                                                              <Show
                                                                when={(metrics.childData?.length ?? 0) > 0}
                                                                fallback={
                                                                  <p class="text-v2-text-text-muted">
                                                                    {ctx.t("detail.noTools")}
                                                                  </p>
                                                                }
                                                              >
                                                                <For each={metrics.childData ?? []}>
                                                                  {(summary) => (
                                                                    <div class="flex flex-col gap-1">
                                                                      <div class="flex items-center justify-between gap-2 text-text-strong">
                                                                        <span>
                                                                          {summary.agent} ({summary.engine})
                                                                        </span>
                                                                        <span class="tabular-nums text-v2-text-text-muted">
                                                                          {ctx.t("detail.toolCalls")}:{" "}
                                                                          {formatter().number(
                                                                            summary.totalCalls ?? summary.tools.length,
                                                                          )}
                                                                        </span>
                                                                      </div>
                                                                      <For each={summary.tools}>
                                                                        {(entry) => (
                                                                          <div class="flex items-center justify-between gap-2 text-text-base">
                                                                            <span class="min-w-0 truncate">
                                                                              {entry.tool}
                                                                              <Show when={entry.command}>
                                                                                {` (${entry.command})`}
                                                                              </Show>
                                                                              <Show when={entry.file}>
                                                                                {` · ${entry.file}`}
                                                                              </Show>
                                                                              <Show
                                                                                when={!entry.file && entry.directory}
                                                                              >
                                                                                {` · ${entry.directory}`}
                                                                              </Show>
                                                                            </span>
                                                                            <span class="shrink-0 tabular-nums text-v2-text-text-muted">
                                                                              {entry.status}
                                                                              <Show
                                                                                when={
                                                                                  entry.duration !== undefined &&
                                                                                  entry.duration !== null
                                                                                }
                                                                              >
                                                                                {` · ${formatDurationMs(entry.duration ?? undefined, formatNumber)}`}
                                                                              </Show>
                                                                              <Show when={entry.includesWait}>
                                                                                {` (${ctx.t("detail.includesWait")})`}
                                                                              </Show>
                                                                            </span>
                                                                          </div>
                                                                        )}
                                                                      </For>
                                                                    </div>
                                                                  )}
                                                                </For>
                                                              </Show>
                                                            </Show>
                                                          </div>
                                                        </Show>
                                                      </div>
                                                    )
                                                  }}
                                                </For>
                                              </div>
                                            </Show>
                                          </div>
                                        </Show>
                                      </div>
                                    </Show>
                                  </Show>
                                </div>
                              )
                            }}
                          </For>
                        </Collapsible.Content>
                      </Collapsible>
                    )}
                  </For>

                  <Show when={windowSummary().remaining !== undefined}>
                    <div data-slot="context-row" data-category="remaining">
                      <div data-slot="context-row-static">
                        <span class="flex min-w-0 items-center gap-2">
                          <span data-slot="context-dot" style={{ "background-color": "var(--ctx-cat-remaining)" }} />
                          <span class="truncate text-v2-text-text-muted">{ctx.t("composition.remaining")}</span>
                        </span>
                        <span class="flex shrink-0 items-center gap-2 tabular-nums text-v2-text-text-muted">
                          <span>{formatter().number(windowSummary().remaining)}</span>
                          <Show when={formatter().share(windowSummary().remaining, windowSummary().limit)}>
                            {(share) => (
                              <span
                                class="context-share"
                                title={ctx.t("composition.remainingShare", { percent: share() })}
                              >
                                {share()}
                              </span>
                            )}
                          </Show>
                        </span>
                      </div>
                    </div>
                  </Show>
                </div>
              </Show>
            </section>

            <section aria-label={ctx.t("usage.latest.title")} class="flex min-w-0 flex-col gap-3">
              <h3 class="text-13-medium text-text-strong">{ctx.t("usage.latest.title")}</h3>
              <p class="text-12-regular text-v2-text-text-muted">{ctx.t("usage.latest.scope")}</p>
              <div class="grid grid-cols-2 gap-4">
                <For each={requestStats}>{(stat) => <Stat label={ctx.t(stat.label)} value={stat.value()} />}</For>
              </div>
            </section>
          </div>
        </Show>

        <Show when={view() === "stats"}>
          <div id={statsPanelId} role="tabpanel" aria-labelledby={statsTabId} class="flex min-w-0 flex-col gap-6">
            <Show when={telemetry()}>
              {(tel) => (
                <>
                  <section aria-label={ctx.t("stats.counts.title")} class="flex min-w-0 flex-col gap-3">
                    <h3 class="text-13-medium text-text-strong">{ctx.t("stats.counts.title")}</h3>
                    <div class="grid grid-cols-2 gap-4">
                      <Stat
                        label={ctx.t("stats.counts.userInputs")}
                        value={formatter().number(tel().counts.userInputs)}
                      />
                      <Stat label={ctx.t("stats.counts.steps")} value={formatter().number(tel().counts.logicalSteps)} />
                      <Stat
                        label={ctx.t("stats.counts.attempts")}
                        value={formatter().number(tel().counts.physicalAttempts)}
                      />
                      <Stat
                        label={ctx.t("stats.counts.completed")}
                        value={formatter().number(tel().counts.completedAttempts)}
                      />
                      <Stat
                        label={ctx.t("stats.counts.failed")}
                        value={formatter().number(tel().counts.failedAttempts)}
                      />
                      <Stat
                        label={ctx.t("stats.counts.cancelled")}
                        value={formatter().number(tel().counts.cancelledAttempts)}
                      />
                      <Stat
                        label={ctx.t("stats.counts.interrupted")}
                        value={formatter().number(tel().counts.interruptedAttempts)}
                      />
                      <Stat
                        label={ctx.t("stats.counts.toolCalls")}
                        value={formatter().number(tel().counts.toolCalls)}
                      />
                    </div>
                    <Show when={tel().counts.logicalStepCoverage === "partial"}>
                      <p class="text-12-regular text-v2-text-text-muted">{ctx.t("stats.counts.partialHistory")}</p>
                    </Show>
                  </section>

                  <section aria-label={ctx.t("stats.cache.title")} class="flex min-w-0 flex-col gap-3">
                    <h3 class="text-13-medium text-text-strong">{ctx.t("stats.cache.title")}</h3>
                    <div class="grid grid-cols-2 gap-4">
                      <Stat
                        label={ctx.t("stats.cache.reuseRate")}
                        value={(() => {
                          const rate = tel().cache.reuseRate

                          return rate !== undefined ? formatter().percent(Math.round(rate * 100) / 100) : "—"
                        })()}
                      />
                      <Stat
                        label={ctx.t("stats.cache.normalizedInput")}
                        value={formatter().number(tel().cache.normalizedInput)}
                      />
                      <Stat
                        label={ctx.t("stats.tokens.thinkingShare")}
                        value={(() => {
                          const share = tel().tokens.thinkingShare

                          return share !== undefined ? formatter().percent(Math.round(share * 100) / 100) : "—"
                        })()}
                      />
                      <Stat
                        label={ctx.t("stats.tokens.unknownPrice")}
                        value={formatter().number(tel().tokens.unknownPriceAttempts)}
                      />
                    </div>
                  </section>

                  <section aria-label={ctx.t("stats.speed.title")} class="flex min-w-0 flex-col gap-3">
                    <h3 class="text-13-medium text-text-strong">{ctx.t("stats.speed.title")}</h3>
                    <div class="grid grid-cols-2 gap-4">
                      <Stat
                        label={ctx.t("stats.speed.latestTtft")}
                        value={formatDurationMs(tel().speed.latestTtftMs, formatNumber)}
                      />
                      <Stat
                        label={ctx.t("stats.speed.avgTps")}
                        value={(() => {
                          const value = tel().speed.avgTps

                          return value !== undefined ? `${formatter().number(Math.round(value * 10) / 10)} tok/s` : "—"
                        })()}
                      />
                      <Stat
                        label={ctx.t("stats.speed.peakTps")}
                        value={(() => {
                          const value = tel().speed.peakTps

                          return value !== undefined ? `${formatter().number(Math.round(value * 10) / 10)} tok/s` : "—"
                        })()}
                      />
                      <Stat
                        label={ctx.t("stats.speed.latestTps")}
                        value={(() => {
                          const value = tel().speed.latestTps

                          return value !== undefined ? `${formatter().number(Math.round(value * 10) / 10)} tok/s` : "—"
                        })()}
                      />
                      <Stat
                        label={ctx.t("stats.speed.modelElapsed")}
                        value={formatDurationMs(tel().speed.modelElapsedMs, formatNumber)}
                      />
                      <Stat
                        label={ctx.t("stats.speed.toolDuration")}
                        value={
                          tel().speed.toolDurationIncludesWait
                            ? `${formatDurationMs(tel().speed.toolDurationMs, formatNumber)} (${ctx.t("detail.includesWait")})`
                            : formatDurationMs(tel().speed.toolDurationMs, formatNumber)
                        }
                      />
                    </div>
                  </section>

                  <SessionStatsCharts
                    attempts={tel().recentAttempts}
                    formatNumber={formatNumber}
                    formatPercent={formatPercent}
                  />
                </>
              )}
            </Show>

            <section aria-label={ctx.t("usage.session.title")} class="flex min-w-0 flex-col gap-3">
              <h3 class="text-13-medium text-text-strong">{ctx.t("usage.session.title")}</h3>
              <p class="text-12-regular text-v2-text-text-muted">{ctx.t("usage.session.scope")}</p>
              <div class="grid grid-cols-2 gap-4">
                <For each={cumulativeStats}>{(stat) => <Stat label={ctx.t(stat.label)} value={stat.value()} />}</For>
              </div>
              <Show when={info()?.missingUsageAttempts}>
                <p class="text-12-regular text-v2-text-text-muted">{ctx.t("usage.session.partial")}</p>
              </Show>
              <Show when={info()?.unknownPriceAttempts}>
                <p class="text-12-regular text-v2-text-text-muted">{ctx.t("usage.session.partialCost")}</p>
              </Show>
              <Show
                when={
                  info() && (info()?.missingUsageAttempts === undefined || info()?.unknownPriceAttempts === undefined)
                }
              >
                <p class="text-12-regular text-v2-text-text-muted">{ctx.t("usage.session.coverageUnknown")}</p>
              </Show>
            </section>
          </div>
        </Show>

        <section aria-label={ctx.t("usage.session.info")} class="min-w-0">
          <Collapsible variant="ghost">
            <Collapsible.Trigger type="button">
              <Collapsible.Arrow />
              {ctx.t("usage.session.info")}
            </Collapsible.Trigger>
            <Collapsible.Content>
              <div class="grid grid-cols-1 @[32rem]:grid-cols-2 gap-4 pt-2">
                <For each={stats}>{(stat) => <Stat label={ctx.t(stat.label)} value={stat.value()} />}</For>
              </div>
            </Collapsible.Content>
          </Collapsible>
        </section>

        <section aria-label={ctx.t("recorded.title")} class="min-w-0">
          <Collapsible variant="ghost">
            <Collapsible.Trigger type="button">
              <Collapsible.Arrow />
              {ctx.t("recorded.title")}
            </Collapsible.Trigger>
            <Collapsible.Content>
              <div class="flex min-w-0 flex-col gap-3 pt-2">
                <div class="flex items-center justify-end gap-2">
                  <Button
                    size="small"
                    variant="ghost"
                    disabled={!metricOwner() || (metrics.owner === metricOwner()?.key && metrics.loading)}
                    onClick={() => void readMetrics()}
                  >
                    {ctx.t("recorded.refresh")}
                  </Button>
                </div>
                <p class="text-12-regular text-text-weak">{ctx.t("recorded.scope")}</p>
                <Show when={metrics.owner === metricOwner()?.key ? metrics.error : undefined}>
                  {(error) => <p role="alert">{error()}</p>}
                </Show>
                <Show when={metrics.stepError.owner === metricOwner()?.key ? metrics.stepError.message : undefined}>
                  {(error) => <p role="alert">{error()}</p>}
                </Show>
                <Show when={cache()}>
                  {(usage) => (
                    <>
                      <div class="grid grid-cols-1 @[32rem]:grid-cols-2 gap-4">
                        <Stat
                          label={ctx.t("recorded.confidence")}
                          value={ctx.t(`recorded.confidence.${usage().confidence}`)}
                        />
                        <Stat
                          label={ctx.t("recorded.hitRate")}
                          value={
                            usage().perStep.length
                              ? formatter().percent(usage().sessionHitRate)
                              : ctx.t("recorded.unknown")
                          }
                        />
                        <Stat
                          label={ctx.t("recorded.cacheTokens")}
                          value={
                            usage().perStep.length
                              ? `${formatter().number(usage().sessionCacheRead)} / ${formatter().number(usage().sessionCacheWrite)}`
                              : ctx.t("recorded.unknown")
                          }
                        />
                        <Stat
                          label={ctx.t("recorded.inputTokens")}
                          value={
                            usage().perStep.length
                              ? formatter().number(usage().sessionTotalInput)
                              : ctx.t("recorded.unknown")
                          }
                        />
                      </div>
                      <For each={usage().perStep}>
                        {(step) => {
                          const message = () =>
                            messages().find((message) => message.id === step.assistantMessageID) ??
                            (metrics.stepOwner === metricOwner()?.key && metrics.step?.id === step.assistantMessageID
                              ? metrics.step
                              : undefined)

                          const elapsed = () => {
                            const value = message()

                            return value?.type === "assistant" && value.time.completed !== undefined
                              ? `${formatter().number((value.time.completed - value.time.created) / 1000)} s`
                              : ctx.t("recorded.unknown")
                          }

                          return (
                            <div class="flex flex-wrap items-center gap-2 text-12-regular">
                              <Button
                                size="small"
                                variant="ghost"
                                onClick={() => void openStep(step.assistantMessageID)}
                              >
                                {ctx.t("recorded.openStep")}: {step.assistantMessageID}
                              </Button>
                              <span>{formatter().percent(step.hitRate)}</span>
                              <span>
                                {ctx.t("recorded.elapsed")}: {elapsed()}
                              </span>
                            </div>
                          )
                        }}
                      </For>
                    </>
                  )}
                </Show>
                <Show when={meta()?.stats}>
                  {(metaStats) => (
                    <div class="grid grid-cols-1 @[32rem]:grid-cols-2 gap-4">
                      <Stat
                        label={ctx.t("recorded.metaTokens")}
                        value={
                          metaStats().totalTokens === undefined
                            ? ctx.t("recorded.unknown")
                            : formatter().number(metaStats().totalTokens)
                        }
                      />
                      <Stat
                        label={ctx.t("recorded.knownTokens")}
                        value={formatter().number(metaStats().recordedTokens)}
                      />
                      <Stat label={ctx.t("recorded.unknownSessions")} value={metaStats().unknownTokenSessionCount} />
                      <Stat
                        label={ctx.t("recorded.attempts")}
                        value={
                          telemetry()?.counts.physicalAttempts !== undefined
                            ? formatter().number(telemetry()?.counts.physicalAttempts)
                            : ctx.t("recorded.unknown")
                        }
                      />
                    </div>
                  )}
                </Show>
                <Show when={metrics.stepOwner === metricOwner()?.key ? metrics.step : undefined}>
                  {(message) => <RawMessageContent message={message()} onRendered={restoreScroll} />}
                </Show>
              </div>
            </Collapsible.Content>
          </Collapsible>
        </section>

        <Show when={systemPrompt()}>
          {(prompt) => (
            <div class="flex flex-col gap-2">
              <div class="text-12-regular text-text-weak">{ctx.t("systemPrompt.title")}</div>
              <div class="border border-border-base rounded-md bg-surface-base px-3 py-2">
                <Markdown text={prompt()} class="text-12-regular" />
              </div>
            </div>
          )}
        </Show>

        <section aria-label={ctx.t("rawMessages.title")} class="min-w-0">
          <Collapsible variant="ghost" class="gap-2">
            <div class="flex items-center justify-between">
              <Collapsible.Trigger type="button">
                <Collapsible.Arrow />
                {ctx.t("rawMessages.title")}
              </Collapsible.Trigger>
              <Button
                size="small"
                variant="ghost"
                class="shrink-0 whitespace-nowrap gap-1.5 px-2 text-text-weak hover:text-text-base"
                onClick={exportSession}
              >
                <Icon name="download" size="small" />
                <span>{ctx.t("export.session")}</span>
              </Button>
            </div>
            <Collapsible.Content>
              <Accordion multiple>
                <For each={messages()}>
                  {(message) => <RawMessage message={message} onRendered={restoreScroll} time={formatter().time} />}
                </For>
              </Accordion>
            </Collapsible.Content>
          </Collapsible>
        </section>
      </div>
    </ScrollView>
  )
}

function same<T>(a: readonly T[] | undefined, b: readonly T[] | undefined) {
  if (a === b) return true

  if (!a || !b) return false

  if (a.length !== b.length) return false

  return a.every((x, i) => x === b[i])
}
