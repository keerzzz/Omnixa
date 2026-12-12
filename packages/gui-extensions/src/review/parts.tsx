import { Match, Show, Switch } from "solid-js"
import { SessionReviewEmptyChangesV2 } from "@omnixa/session-ui/v2/session-review-empty-changes-v2"
import { SessionReviewEmptyNoGitV2 } from "@omnixa/session-ui/v2/session-review-empty-no-git-v2"
import { Select } from "@omnixa/ui/select"
import { Button } from "@omnixa/ui/button"
import { useExtension } from "../sdk"
import type { ReviewMode, ReviewModel } from "./model"

export function ReviewTitle(props: { review: ReviewModel }) {
  const ctx = useExtension()

  const label = (option: ReviewMode) => {
    if (option === "git") return ctx.t("ui.sessionReview.title.git")

    if (option === "branch") return ctx.t("ui.sessionReview.title.branch")

    if (option === "response") return ctx.t("delivery.responseTitle")

    return ctx.t("ui.sessionReview.title.lastTurn")
  }

  return (
    <Show when={props.review.canReview() && props.review.options().length > 0}>
      <Show
        when={props.review.options().length === 1 && props.review.options()[0]}
        fallback={
          <Select
            options={props.review.options()}
            current={props.review.mode()}
            label={label}
            placement="bottom-start"
            gutter={6}
            onSelect={(option) => option && props.review.setMode(option)}
          />
        }
      >
        {(only) => (
          <span class="inline-flex h-6 items-center ps-2 pe-1 text-[13px] leading-[var(--line-height-compact)] font-[530] tracking-[-0.04px] text-v2-text-text-base">
            {label(only())}
          </span>
        )}
      </Show>
    </Show>
  )
}

export function ReviewEmpty(props: { review: ReviewModel; desktop?: boolean }) {
  const ctx = useExtension()

  const text = () => {
    if (props.review.mode() === "git") return ctx.t("empty.git")

    if (props.review.mode() === "branch") return ctx.t("empty.branch")

    return ctx.t("noChanges")
  }

  return (
    <Switch>
      <Match when={props.review.error()}>
        <ReviewFailure review={props.review} />
      </Match>
      <Match when={props.review.deliveryNotice()}>
        {(notice) => {
          const message = () => {
            const value = notice()

            if (value.reason === "missing") return ctx.t("delivery.missingDiff", { file: value.file })

            if (value.file) return ctx.t("delivery.historyUnavailableFile", { file: value.file })

            return ctx.t("delivery.historyUnavailable")
          }

          return (
            <div
              data-slot="review-delivery-missing"
              class="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-v2-text-text-muted"
            >
              <p role="status">{message()}</p>
              <Button size="small" variant="outline" onClick={props.review.dismissDeliveryNotice}>
                {ctx.t(props.review.showAvailable() ? "delivery.showAvailable" : "delivery.showCurrent")}
              </Button>
            </div>
          )
        }}
      </Match>
      <Match when={props.review.loading()}>
        <div class={props.desktop ? "px-6 py-4 text-text-weak" : "px-2 py-2 text-text-weak"}>
          {ctx.t("loadingChanges")}
        </div>
      </Match>
      <Match when={props.review.mode() !== "response" && props.review.noGit()}>
        <div class="h-full flex flex-col">
          <SessionReviewEmptyNoGitV2 pending={props.review.initializingGit()} onInitGit={props.review.initializeGit} />
        </div>
      </Match>
      <Match when={props.desktop}>
        <SessionReviewEmptyChangesV2 />
      </Match>
      <Match when={true}>
        <div class="h-full pb-64 -mt-4 flex flex-col items-center justify-center text-center gap-6">
          <div class="text-14-regular text-text-weak max-w-56">{text()}</div>
        </div>
      </Match>
    </Switch>
  )
}

export function ReviewFailure(props: { review: ReviewModel }) {
  const ctx = useExtension()

  return (
    <Show when={props.review.error()}>
      <div role="alert" class="flex shrink-0 items-center justify-between gap-2 px-3 py-2 text-[12px]">
        <span>{props.review.error()}</span>
        <Button
          size="small"
          variant="ghost"
          disabled={props.review.refreshing()}
          onClick={() => void props.review.retry()}
        >
          {ctx.t("retry")}
        </Button>
      </div>
    </Show>
  )
}
