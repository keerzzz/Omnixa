import type {
  ExecutionSourceHandoffReceipt,
  ModelSelection,
  SessionAttemptInfo,
  SessionMessageAssistant,
} from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { useI18n } from "@omnixa/ui/context/i18n"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { Popover } from "@omnixa/ui/popover"
import { Tooltip } from "@omnixa/ui/tooltip"
import { For, Show, createMemo, createResource } from "solid-js"
import { createStore } from "solid-js/store"
import { useData } from "../context"

export function AssistantAttemptsPopover(props: { messages: readonly SessionMessageAssistant[] }) {
  const i18n = useI18n()
  const [state, setState] = createStore({ open: false })
  const messages = createMemo(() =>
    props.messages.filter((message) => Boolean(message.attempts?.length || message.executionMeta)),
  )

  const title = () => {
    const attemptCount = messages().reduce((count, message) => count + (message.attempts?.length ?? 0), 0)
    if (attemptCount > 0) return i18n.plural("ui.modelAttempts.title", attemptCount)
    return i18n.t("ui.executionDetails.title")
  }

  return (
    <Show when={messages().length}>
      <Tooltip appearance="compact" value={title()} placement="top" gutter={4}>
        <Popover
          open={state.open}
          onOpenChange={(open) => setState("open", open)}
          title={title()}
          placement="top-end"
          triggerAs={IconButton}
          triggerProps={{ variant: "ghost", size: "small", "aria-label": title() }}
          trigger={<Icon name="info" size="small" />}
          class="flex min-h-0 flex-col [&>[data-slot=popover-body]]:min-h-0 [&>[data-slot=popover-body]]:overflow-y-auto"
          style={{
            "max-width": "min(560px, calc(100vw - 24px))",
            width: "560px",
            "max-height": "min(70dvh, 640px, var(--kb-popper-content-available-height))",
          }}
        >
          <Show when={state.open}>
            <AssistantAttemptsBody messages={messages()} />
          </Show>
        </Popover>
      </Tooltip>
    </Show>
  )
}

function AssistantAttemptsBody(props: { messages: readonly SessionMessageAssistant[] }) {
  const data = useData()
  const i18n = useI18n()
  const [bindings, { refetch }] = createResource(
    () => {
      if (!data.executionDetails || !data.sessionID) return undefined
      const external = props.messages.filter((message) => message.executionMeta)
      if (!external.length) return undefined
      return JSON.stringify([
        data.sessionID,
        ...external.map((message) => [message.executionMeta?.executionID, message.time.completed]),
      ])
    },
    () => data.executionDetails!(data.sessionID!),
  )

  return (
    <div class="flex min-w-0 flex-col gap-4">
      <Show when={bindings.loading}>
        <p class="text-12-regular text-text-weak" role="status">
          {i18n.t("ui.executionDetails.loading")}
        </p>
      </Show>
      <Show when={bindings.error}>
        <div class="flex flex-wrap items-center justify-between gap-2" role="alert">
          <p class="text-12-regular text-text-weak">{i18n.t("ui.executionDetails.loadFailed")}</p>
          <Button size="small" variant="ghost" onClick={() => void refetch()}>
            {i18n.t("ui.executionDetails.retry")}
          </Button>
        </div>
      </Show>
      <For each={props.messages}>
        {(message) => (
          <AssistantAttemptDetails
            message={message}
            receipt={
              !bindings.loading && !bindings.error
                ? bindings()?.receipts.find((receipt) =>
                    message.executionMeta?.handoffReceiptID
                      ? receipt.receiptID === message.executionMeta.handoffReceiptID
                      : receipt.executionID === message.executionMeta?.executionID,
                  )
                : undefined
            }
          />
        )}
      </For>
    </div>
  )
}

function AssistantAttemptDetails(props: { message: SessionMessageAssistant; receipt?: ExecutionSourceHandoffReceipt }) {
  const i18n = useI18n()
  const data = useData()
  const number = createMemo(() => new Intl.NumberFormat(i18n.locale()))

  const money = createMemo(
    () => new Intl.NumberFormat(i18n.locale(), { style: "currency", currency: "USD", maximumFractionDigits: 6 }),
  )

  const time = createMemo(() => new Intl.DateTimeFormat(i18n.locale(), { dateStyle: "short", timeStyle: "medium" }))

  const modelLabel = (model: ModelSelection) => {
    if ("type" in model) {
      const group = data.store.modelGroups?.find((group) => group.groupID === model.groupID)

      return i18n.t("ui.message.modelGroup", { name: group?.definition?.name || model.groupID })
    }

    return `${data.store.provider?.all.get(model.providerID)?.models[model.id]?.name ?? model.id} (${model.providerID})${model.variant ? ` #${model.variant}` : ""}`
  }

  const firstOutput = (attempt: SessionAttemptInfo) =>
    attempt.observations.find((observation) => observation.firstOutputAt !== undefined)?.firstOutputAt

  const firstToken = (attempt: SessionAttemptInfo) =>
    attempt.observations.find((observation) => observation.firstTokenAt !== undefined)?.firstTokenAt

  const cost = (amount: number | undefined) =>
    amount === undefined ? i18n.t("ui.modelAttempts.notReported") : money().format(amount)

  const failureLabel = (failure: NonNullable<SessionAttemptInfo["reason"]>) =>
    [
      i18n.tDynamic(`ui.modelAttempts.failureReason.${failure.reason}`, failure.reason),
      ...(failure.classification
        ? [i18n.tDynamic(`ui.modelAttempts.failureClassification.${failure.classification}`, failure.classification)]
        : []),
    ].join(" · ")

  return (
    <section class="w-full min-w-0 text-13-regular">
      <div class="flex min-w-0 flex-col gap-3 pt-2">
        <div class="flex min-w-0 flex-col gap-2 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02/50 p-3">
          <dl class="grid min-w-0 grid-cols-[136px_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5 text-12-regular">
            <dt class="text-text-weak">{i18n.t("ui.modelAttempts.messageID")}</dt>
            <dd class="truncate font-mono text-text-base" title={props.message.id}>
              {props.message.id}
            </dd>
            <dt class="text-text-weak">{i18n.t("ui.modelAttempts.knownCost")}</dt>
            <dd class="font-medium tabular-nums text-text-strong">{cost(props.message.cost)}</dd>
            <Show when={props.message.unknownPriceAttempts !== undefined}>
              <dt class="text-text-weak">{i18n.t("ui.modelAttempts.unknownPrices")}</dt>
              <dd class="tabular-nums text-text-base">{number().format(props.message.unknownPriceAttempts ?? 0)}</dd>
            </Show>
            <Show when={props.message.missingUsageAttempts !== undefined}>
              <dt class="text-text-weak">{i18n.t("ui.modelAttempts.missingUsage")}</dt>
              <dd class="tabular-nums text-text-base">{number().format(props.message.missingUsageAttempts ?? 0)}</dd>
            </Show>
            <Show when={props.message.executionMeta}>
              {(meta) => (
                <>
                  <dt class="text-text-weak">{i18n.t("ui.executionDetails.source")}</dt>
                  <dd class="truncate font-mono text-text-strong" title={meta().contributionID}>
                    {meta().sourceID}
                  </dd>
                  <Show when={meta().requestedModel}>
                    <dt class="text-text-weak">{i18n.t("ui.executionDetails.requestedModel")}</dt>
                    <dd class="truncate font-mono text-text-base">{meta().requestedModel}</dd>
                  </Show>
                  <Show when={meta().resolvedRuntime?.model}>
                    <dt class="text-text-weak">{i18n.t("ui.executionDetails.resolvedModel")}</dt>
                    <dd class="truncate font-mono text-text-strong">
                      {meta().resolvedRuntime?.model}
                      <Show when={meta().resolvedRuntime?.provider}>
                        {(provider) => <span class="text-text-weak"> ({provider()})</span>}
                      </Show>
                    </dd>
                  </Show>
                  <Show when={meta().resolvedRuntime?.reroutedFromModel}>
                    <dt class="text-text-weak">{i18n.t("ui.executionDetails.reroutedFrom")}</dt>
                    <dd class="truncate font-mono text-text-weak">{meta().resolvedRuntime?.reroutedFromModel}</dd>
                  </Show>
                  <Show when={meta().handoffStrategy}>
                    <dt class="text-text-weak">{i18n.t("ui.executionDetails.handoff")}</dt>
                    <dd class="truncate font-mono text-text-base">{meta().handoffStrategy}</dd>
                  </Show>
                  <Show when={meta().nativeID}>
                    <dt class="text-text-weak">{i18n.t("ui.executionDetails.nativeSession")}</dt>
                    <dd class="truncate font-mono text-text-base" title={meta().nativeID}>
                      {meta().nativeID}
                    </dd>
                  </Show>
                </>
              )}
            </Show>
          </dl>
          <Show when={props.receipt}>
            {(receipt) => (
              <div
                class="flex min-w-0 flex-col gap-3 border-t border-v2-border-border-base pt-3"
                data-slot="execution-handoff-receipt"
              >
                <dl class="grid min-w-0 grid-cols-[136px_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5 text-12-regular">
                  <dt class="text-text-weak">{i18n.t("ui.executionDetails.handoffStatus")}</dt>
                  <dd class="text-text-base">
                    {i18n.tDynamic(`ui.executionDetails.status.${receipt().status}`, receipt().status)}
                  </dd>
                  <dt class="text-text-weak">{i18n.t("ui.executionDetails.includedMessages")}</dt>
                  <dd class="break-words font-mono text-text-base">
                    {receipt().includedMessageIDs.join(", ") || i18n.t("ui.executionDetails.none")}
                  </dd>
                </dl>
                <div class="flex min-w-0 flex-col gap-1.5">
                  <h4 class="text-12-medium text-text-strong">{i18n.t("ui.executionDetails.omissions")}</h4>
                  <Show
                    when={receipt().omissions.length}
                    fallback={<p class="text-12-regular text-text-weak">{i18n.t("ui.executionDetails.none")}</p>}
                  >
                    <ul class="flex min-w-0 flex-col gap-2 text-12-regular">
                      <For each={receipt().omissions}>
                        {(omission) => (
                          <li class="min-w-0 break-words">
                            <p class="text-text-base">
                              <span class="font-mono">
                                {omission.kind} · {omission.reason}
                              </span>
                              <Show when={omission.count !== undefined}>
                                <span class="text-text-weak">
                                  {" "}
                                  · {i18n.plural("ui.executionDetails.omittedCount", omission.count ?? 0)}
                                </span>
                              </Show>
                            </p>
                            <Show when={omission.ids?.length}>
                              <p class="font-mono text-text-weak">{omission.ids?.join(", ")}</p>
                            </Show>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </div>
                <Show when={receipt().attachments.length}>
                  <div class="flex min-w-0 flex-col gap-1.5">
                    <h4 class="text-12-medium text-text-strong">{i18n.t("ui.executionDetails.attachments")}</h4>
                    <ul class="flex min-w-0 flex-col gap-2 text-12-regular">
                      <For each={receipt().attachments}>
                        {(attachment) => (
                          <li class="min-w-0 break-words text-text-base">
                            <p>
                              {attachment.name || i18n.t("ui.executionDetails.unnamedAttachment")} ·{" "}
                              {i18n.t(
                                attachment.delivered ? "ui.executionDetails.delivered" : "ui.executionDetails.omitted",
                              )}
                            </p>
                            <p class="font-mono text-text-weak">
                              {attachment.mode}
                              {attachment.reason ? ` · ${attachment.reason}` : ""}
                            </p>
                          </li>
                        )}
                      </For>
                    </ul>
                  </div>
                </Show>
              </div>
            )}
          </Show>
        </div>
        <For each={props.message.attempts}>
          {(attempt) => {
            const latency = () => {
              const token = firstToken(attempt)

              return token !== undefined && token >= attempt.started ? token - attempt.started : undefined
            }

            const rate = () => {
              const token = firstToken(attempt)
              const terminal = attempt.terminal

              if (
                token === undefined ||
                terminal?.providerEndedAt === undefined ||
                !terminal.usage ||
                terminal.providerEndedAt <= token
              )
                return

              return ((terminal.usage.output + terminal.usage.reasoning) * 1_000) / (terminal.providerEndedAt - token)
            }

            const quotaStatus = () => {
              const quota = attempt.quota

              if (!quota) return "unknown"

              if (quota.status !== "known") return quota.status

              if (quota.freshUntil !== undefined && quota.freshUntil <= attempt.started) return "stale"

              return "known"
            }

            const durationText = () =>
              attempt.terminal
                ? i18n.t("ui.modelAttempts.durationMs", {
                    ms: number().format((attempt.terminal.ended ?? attempt.started) - attempt.started),
                  })
                : i18n.t("ui.modelAttempts.notObserved")

            const costText = () =>
              attempt.quote.status === "unknown"
                ? i18n.t("ui.modelAttempts.quote.unknown")
                : cost(attempt.terminal?.cost)

            const connectionText = () =>
              attempt.connection
                ? i18n.t(
                    attempt.connection.type === "credential"
                      ? "ui.modelAttempts.account"
                      : "ui.modelAttempts.environment",
                    {
                      name: attempt.connection.type === "credential" ? attempt.connection.id : attempt.connection.name,
                    },
                  )
                : i18n.t("ui.modelAttempts.notObserved")

            return (
              <section class="flex min-w-0 flex-col gap-3 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-01 p-3">
                <h4 class="text-13-medium text-text-strong">
                  {i18n.t("ui.modelAttempts.attempt", {
                    ordinal: number().format(attempt.ordinal + 1),
                    model: modelLabel(attempt.model),
                  })}
                </h4>
                <div class="grid min-w-0 grid-cols-2 gap-2">
                  <div class="flex min-w-0 flex-col gap-0.5 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02/40 px-2.5 py-1.5">
                    <span class="truncate text-12-regular text-text-weak">{i18n.t("ui.modelAttempts.duration")}</span>
                    <span class="truncate text-13-medium tabular-nums text-text-strong">{durationText()}</span>
                  </div>
                  <div class="flex min-w-0 flex-col gap-0.5 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02/40 px-2.5 py-1.5">
                    <span class="truncate text-12-regular text-text-weak">{i18n.t("ui.modelAttempts.cost")}</span>
                    <span class="truncate text-13-medium tabular-nums text-text-strong">{costText()}</span>
                  </div>
                  <div class="flex min-w-0 flex-col gap-0.5 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02/40 px-2.5 py-1.5">
                    <span class="truncate text-12-regular text-text-weak">{i18n.t("ui.modelAttempts.ttft")}</span>
                    <span class="truncate text-13-medium tabular-nums text-text-strong">
                      {latency() === undefined
                        ? i18n.t("ui.modelAttempts.notObserved")
                        : i18n.t("ui.modelAttempts.durationMs", { ms: number().format(latency()!) })}
                    </span>
                  </div>
                  <div class="flex min-w-0 flex-col gap-0.5 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02/40 px-2.5 py-1.5">
                    <span class="truncate text-12-regular text-text-weak">{i18n.t("ui.modelAttempts.tps")}</span>
                    <span class="truncate text-13-medium tabular-nums text-text-strong">
                      {rate() === undefined
                        ? i18n.t("ui.modelAttempts.notObserved")
                        : i18n.t("ui.modelAttempts.tokensPerSecond", { rate: number().format(rate()!) })}
                    </span>
                  </div>
                </div>
                <Show
                  when={attempt.terminal?.usage}
                  fallback={<p class="text-12-regular text-text-weak">{i18n.t("ui.modelAttempts.usageMissing")}</p>}
                >
                  {(usage) => (
                    <dl class="grid min-w-0 grid-cols-5 gap-1.5 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02/30 p-2 text-center">
                      <div class="flex min-w-0 flex-col gap-0.5">
                        <dt class="truncate text-12-regular text-text-weak">
                          {i18n.t("ui.modelAttempts.tokens.input")}
                        </dt>
                        <dd class="text-12-medium tabular-nums text-text-strong">{number().format(usage().input)}</dd>
                      </div>
                      <div class="flex min-w-0 flex-col gap-0.5">
                        <dt class="truncate text-12-regular text-text-weak">
                          {i18n.t("ui.modelAttempts.tokens.output")}
                        </dt>
                        <dd class="text-12-medium tabular-nums text-text-strong">{number().format(usage().output)}</dd>
                      </div>
                      <div class="flex min-w-0 flex-col gap-0.5">
                        <dt class="truncate text-12-regular text-text-weak">
                          {i18n.t("ui.modelAttempts.tokens.reasoning")}
                        </dt>
                        <dd class="text-12-medium tabular-nums text-text-strong">
                          {number().format(usage().reasoning)}
                        </dd>
                      </div>
                      <div class="flex min-w-0 flex-col gap-0.5">
                        <dt class="truncate text-12-regular text-text-weak">
                          {i18n.t("ui.modelAttempts.tokens.cacheRead")}
                        </dt>
                        <dd class="text-12-medium tabular-nums text-text-strong">
                          {number().format(usage().cache.read)}
                        </dd>
                      </div>
                      <div class="flex min-w-0 flex-col gap-0.5">
                        <dt class="truncate text-12-regular text-text-weak">
                          {i18n.t("ui.modelAttempts.tokens.cacheWrite")}
                        </dt>
                        <dd class="text-12-medium tabular-nums text-text-strong">
                          {number().format(usage().cache.write)}
                        </dd>
                      </div>
                    </dl>
                  )}
                </Show>
                <dl class="grid min-w-0 grid-cols-[136px_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5 border-t border-v2-border-border-base pt-2.5 text-12-regular [&>dd]:min-w-0 [&>dd]:break-words">
                  <dt class="text-text-weak">{i18n.t("ui.modelAttempts.status")}</dt>
                  <dd class="font-medium text-text-strong">
                    {i18n.t(`ui.modelAttempts.status.${attempt.terminal?.status ?? "started"}`)}
                  </dd>
                  <dt class="text-text-weak">{i18n.t("ui.modelAttempts.transition")}</dt>
                  <dd>{i18n.t(`ui.modelAttempts.transition.${attempt.transition}`)}</dd>
                  <Show when={attempt.reason}>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.transitionReason")}</dt>
                    <dd>{attempt.reason ? failureLabel(attempt.reason) : undefined}</dd>
                  </Show>
                  <dt class="text-text-weak">{i18n.t("ui.modelAttempts.selection")}</dt>
                  <dd>{modelLabel(attempt.selection)}</dd>
                  <dt class="text-text-weak">{i18n.t("ui.modelAttempts.apiModel")}</dt>
                  <dd class="truncate font-mono" title={attempt.apiModelID}>
                    {attempt.apiModelID}
                  </dd>
                  <dt class="text-text-weak">{i18n.t("ui.modelAttempts.connection")}</dt>
                  <dd class="truncate" title={connectionText()}>
                    {connectionText()}
                  </dd>
                  <dt class="text-text-weak">{i18n.t("ui.modelAttempts.attemptID")}</dt>
                  <dd class="truncate font-mono text-text-weak" title={attempt.attemptID}>
                    {attempt.attemptID}
                  </dd>
                  <dt class="text-text-weak">{i18n.t("ui.modelAttempts.started")}</dt>
                  <dd class="tabular-nums">{time().format(attempt.started)}</dd>
                  <Show when={attempt.terminal}>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.ended")}</dt>
                    <dd class="tabular-nums">{time().format(attempt.terminal?.ended ?? attempt.started)}</dd>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.delivery")}</dt>
                    <dd>{i18n.t(`ui.modelAttempts.delivery.${attempt.terminal?.delivery ?? "unknown"}`)}</dd>
                  </Show>
                  <Show when={firstOutput(attempt) !== undefined}>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.firstOutput")}</dt>
                    <dd class="tabular-nums">{time().format(firstOutput(attempt) ?? attempt.started)}</dd>
                  </Show>
                  <Show when={attempt.terminal?.providerEndedAt !== undefined}>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.providerEnded")}</dt>
                    <dd class="tabular-nums">{time().format(attempt.terminal?.providerEndedAt)}</dd>
                  </Show>
                  <Show when={attempt.quota}>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.quota")}</dt>
                    <dd>{i18n.t(`ui.modelAttempts.quota.status.${quotaStatus()}`)}</dd>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.quota.source")}</dt>
                    <dd>{attempt.quota?.source}</dd>
                    <Show when={attempt.quota?.reason}>
                      {(reason) => (
                        <>
                          <dt class="text-text-weak">{i18n.t("ui.modelAttempts.quota.reason")}</dt>
                          <dd>{i18n.t(`ui.modelAttempts.quota.reason.${reason()}`)}</dd>
                        </>
                      )}
                    </Show>
                    <Show when={attempt.quota?.observedAt !== undefined}>
                      <dt class="text-text-weak">{i18n.t("ui.modelAttempts.quota.observed")}</dt>
                      <dd class="tabular-nums">{time().format(attempt.quota?.observedAt)}</dd>
                    </Show>
                    <Show when={attempt.quota?.freshUntil !== undefined}>
                      <dt class="text-text-weak">{i18n.t("ui.modelAttempts.quota.freshUntil")}</dt>
                      <dd class="tabular-nums">{time().format(attempt.quota?.freshUntil)}</dd>
                    </Show>
                  </Show>
                  <dt class="text-text-weak">{i18n.t("ui.modelAttempts.quote")}</dt>
                  <dd>{i18n.t(`ui.modelAttempts.quote.${attempt.quote.status}`)}</dd>
                  <dt class="text-text-weak">{i18n.t("ui.modelAttempts.quoteOrigin")}</dt>
                  <dd>
                    {attempt.quoteOrigin
                      ? i18n.tDynamic(`ui.modelAttempts.quoteOrigin.${attempt.quoteOrigin}`, attempt.quoteOrigin)
                      : i18n.t("ui.modelAttempts.notReported")}
                  </dd>
                  <Show when={"source" in attempt.quote && attempt.quote.source}>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.quoteSource")}</dt>
                    <dd>{"source" in attempt.quote ? attempt.quote.source : undefined}</dd>
                  </Show>
                  <Show when={"validFrom" in attempt.quote && attempt.quote.validFrom !== undefined}>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.quoteValidFrom")}</dt>
                    <dd class="tabular-nums">
                      {"validFrom" in attempt.quote ? time().format(attempt.quote.validFrom) : undefined}
                    </dd>
                  </Show>
                  <Show when={"validUntil" in attempt.quote && attempt.quote.validUntil !== undefined}>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.quoteValidUntil")}</dt>
                    <dd class="tabular-nums">
                      {"validUntil" in attempt.quote ? time().format(attempt.quote.validUntil) : undefined}
                    </dd>
                  </Show>
                  <Show when={attempt.terminal?.failure}>
                    <dt class="text-text-weak">{i18n.t("ui.modelAttempts.failure")}</dt>
                    <dd>
                      {attempt.terminal?.failure ? failureLabel(attempt.terminal.failure) : undefined}
                      {attempt.terminal?.failure?.status !== undefined ? ` · ${attempt.terminal.failure.status}` : ""}
                    </dd>
                  </Show>
                </dl>
                <Show when={attempt.preparedDeployment || attempt.observations.length}>
                  <div class="flex min-w-0 flex-col gap-1.5 border-t border-v2-border-border-base pt-2.5 text-12-regular text-text-weak">
                    <Show when={attempt.preparedDeployment}>
                      <p
                        class="truncate rounded bg-v2-background-bg-layer-02/50 px-2 py-1 font-mono"
                        title={`${attempt.preparedDeployment?.route ?? ""} · ${attempt.preparedDeployment?.protocol ?? ""} · ${attempt.preparedDeployment?.endpoint ?? ""}`}
                      >
                        {i18n.t("ui.modelAttempts.prepared", {
                          route: attempt.preparedDeployment?.route ?? "",
                          protocol: attempt.preparedDeployment?.protocol ?? "",
                          endpoint: attempt.preparedDeployment?.endpoint ?? "",
                        })}
                      </p>
                    </Show>
                    <For each={attempt.observations}>
                      {(observation) => (
                        <div class="flex min-w-0 flex-col gap-0.5 rounded bg-v2-background-bg-layer-02/30 px-2 py-1">
                          <span class="break-words">
                            {i18n.t("ui.modelAttempts.observation", {
                              time: time().format(observation.observedAt),
                              transport: observation.transport
                                ? i18n.tDynamic(
                                    `ui.modelAttempts.transport.${observation.transport}`,
                                    observation.transport,
                                  )
                                : i18n.t("ui.modelAttempts.notObserved"),
                              delivery: observation.delivery
                                ? i18n.t(`ui.modelAttempts.delivery.${observation.delivery}`)
                                : i18n.t("ui.modelAttempts.notObserved"),
                            })}
                          </span>
                          <Show when={observation.deployment}>
                            <span
                              class="truncate font-mono"
                              title={`${observation.deployment?.route} · ${observation.deployment?.protocol} · ${observation.deployment?.endpoint}`}
                            >
                              {observation.deployment?.route} · {observation.deployment?.protocol} ·{" "}
                              {observation.deployment?.endpoint}
                            </span>
                          </Show>
                          <Show when={observation.gatewayReport}>
                            {(report) => (
                              <span class="block break-words text-text-base">
                                {i18n.tDynamic(
                                  `ui.modelAttempts.gatewayReport.${report().source}`,
                                  i18n.t("ui.modelAttempts.gatewayReport"),
                                )}
                                <Show when={report().provider}>
                                  <span class="block">
                                    {i18n.t("ui.modelAttempts.gatewayProvider", { provider: report().provider! })}
                                  </span>
                                </Show>
                                <Show when={report().model}>
                                  <span class="block">
                                    {i18n.t("ui.modelAttempts.gatewayModel", { model: report().model! })}
                                  </span>
                                </Show>
                              </span>
                            )}
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
                <Show when={attempt.terminal?.gatewayAttempts?.length}>
                  <div class="flex min-w-0 flex-col gap-2 border-t border-border-weak pt-2">
                    <p class="font-medium text-text-weak">{i18n.t("ui.modelAttempts.gatewayAttempts")}</p>
                    <For each={attempt.terminal?.gatewayAttempts ?? []}>
                      {(gatewayAttempt) => (
                        <div class="flex min-w-0 flex-col gap-1 text-text-weak">
                          <span>
                            {i18n.t("ui.modelAttempts.gatewayAttempt", {
                              ordinal: number().format(gatewayAttempt.ordinal + 1),
                              target:
                                [gatewayAttempt.provider, gatewayAttempt.model].filter(Boolean).join(" / ") ||
                                i18n.t("ui.modelAttempts.notReported"),
                            })}
                            {gatewayAttempt.status !== undefined ? ` · ${gatewayAttempt.status}` : ""}
                            {gatewayAttempt.durationMs !== undefined
                              ? ` · ${i18n.t("ui.modelAttempts.durationMs", { ms: number().format(gatewayAttempt.durationMs) })}`
                              : ""}
                          </span>
                          <Show when={gatewayAttempt.account}>
                            <span class="break-all">
                              {i18n.t("ui.modelAttempts.gatewayAccount", { account: gatewayAttempt.account! })}
                            </span>
                          </Show>
                          <span>
                            {gatewayAttempt.quote
                              ? i18n.t(`ui.modelAttempts.quote.${gatewayAttempt.quote.status}`)
                              : i18n.t("ui.modelAttempts.quote.unknown")}
                            {gatewayAttempt.cost !== undefined ? ` · ${cost(gatewayAttempt.cost)}` : ""}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
                <Show when={"prices" in attempt.quote && attempt.quote.prices.length}>
                  <div class="max-w-full overflow-x-auto">
                    <table class="w-full text-start tabular-nums">
                      <caption class="pb-1 text-start text-text-weak">{i18n.t("ui.modelAttempts.prices")}</caption>
                      <thead>
                        <tr>
                          <th class="pr-3 text-start">{i18n.t("ui.modelAttempts.priceTier")}</th>
                          <th class="pr-3 text-start">{i18n.t("ui.modelAttempts.tokens.input")}</th>
                          <th class="pr-3 text-start">{i18n.t("ui.modelAttempts.tokens.output")}</th>
                          <th class="pr-3 text-start">{i18n.t("ui.modelAttempts.tokens.cacheRead")}</th>
                          <th class="text-start">{i18n.t("ui.modelAttempts.tokens.cacheWrite")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={"prices" in attempt.quote ? attempt.quote.prices : []}>
                          {(price) => (
                            <tr>
                              <td class="pr-3">
                                {price.tier ? number().format(price.tier.size) : i18n.t("ui.modelAttempts.basePrice")}
                              </td>
                              <td class="pr-3">{money().format(price.input)}</td>
                              <td class="pr-3">{money().format(price.output)}</td>
                              <td class="pr-3">{money().format(price.cache.read)}</td>
                              <td>{money().format(price.cache.write)}</td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                </Show>
              </section>
            )
          }}
        </For>
      </div>
    </section>
  )
}
