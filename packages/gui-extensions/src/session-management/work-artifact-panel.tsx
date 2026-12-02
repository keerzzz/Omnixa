import {
  isConflictError,
  isFileNotFoundError,
  type SessionMessageInfo,
  type WorkArtifactApplyOutput,
  type WorkArtifactStatusOutput,
  type WorkReviewReview,
} from "@omnixa/client/promise"
import { MarkdownProvider, useMarkdown } from "@omnixa/session-ui/context/markdown"
import { Markdown } from "@omnixa/session-ui/markdown"
import { Badge } from "@omnixa/ui/badge"
import { Button } from "@omnixa/ui/button"
import { useFileComponent } from "@omnixa/ui/context/file"
import { SegmentedControl, SegmentedControlItem } from "@omnixa/ui/segmented-control"
import { TextField } from "@omnixa/ui/text-field"
import { errorMessage } from "@omnixa/util/error"
import { getDirectory } from "@omnixa/util/path"
import { Option, Schema } from "effect"
import { createMemo, Match, onCleanup, Show, Switch, untrack } from "solid-js"
import { Dynamic } from "solid-js/web"
import { createKeyed, useExtension, type MountedSession, type SessionScreen } from "../sdk"
import type SessionManagement from "./index"

type ArtifactViewMode = "rendered" | "source" | "diff"

type ArtifactReceipt = WorkArtifactStatusOutput["artifact"] | WorkArtifactApplyOutput

type ArtifactState = {
  owner: string | undefined
  sessionID: string | undefined
  operation: symbol | undefined
  title: string
  relativePath: string
  pending: "apply" | "read" | "review" | undefined
  outcome: "candidate" | "written" | "applied" | "different" | "missing" | "readFailed" | "failed"
  receipt: ArtifactReceipt | undefined
  review: WorkReviewReview | undefined
  requireReview: boolean
  candidateDigest: string | undefined
  diskContent: string | undefined
  diskDigest: string | undefined
  intent: { key: string; id: string } | undefined
  error: string | undefined
  confirm: boolean
}

type ArtifactProps = { session: MountedSession; active: boolean; screen: SessionScreen }

type ReadLifecycle = {
  active: boolean
  read: number
  statusRead: number
  digestRead: number
  controller: AbortController | undefined
}

const sessionEventDataSchema = Schema.Struct({ sessionID: Schema.String })

const decodeSessionEventData = Schema.decodeUnknownOption(sessionEventDataSchema)

async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = input instanceof Uint8Array ? input : new TextEncoder().encode(input)
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer)

  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

function resolveRelativePath(base: string, href: string) {
  const target = href.replaceAll("\\", "/")

  if (target.startsWith("/")) return undefined
  const dir = base.replaceAll("\\", "/")
  const segments = dir.split("/").filter(Boolean)

  for (const segment of target.split("/")) {
    if (!segment || segment === ".") continue

    if (segment !== "..") {
      segments.push(segment)
      continue
    }

    if (segments.length === 0) return undefined
    segments.pop()
  }

  return `${dir.startsWith("/") ? "/" : ""}${segments.join("/")}`
}

function hasAssistantText(item: SessionMessageInfo): item is Extract<SessionMessageInfo, { type: "assistant" }> {
  return item.type === "assistant" && item.content.some((part) => part.type === "text" && part.text.length > 0)
}

export function WorkArtifactPanel(props: ArtifactProps) {
  return (
    <Show when={props.session.key} keyed>
      {(_key) => <WorkArtifactContent session={props.session} active={props.active} screen={props.screen} />}
    </Show>
  )
}

function WorkArtifactContent(props: ArtifactProps) {
  const ctx = useExtension<typeof SessionManagement>()
  const fileComponent = useFileComponent()
  const parentMarkdown = useMarkdown()
  const data = () => props.session.server.data
  const stored = ctx.stores.artifact(props.session)

  const lifecycle: ReadLifecycle = {
    active: true,
    read: 0,
    statusRead: 0,
    digestRead: 0,
    controller: undefined,
  }

  const [state, write] = ctx.storage.memory<ArtifactState>(`artifact.${props.session.key}`, {
    initial: {
      owner: undefined,
      sessionID: undefined,
      operation: undefined,
      title: "",
      relativePath: "",
      pending: undefined,
      outcome: "candidate",
      receipt: undefined,
      review: undefined,
      requireReview: false,
      candidateDigest: undefined,
      diskContent: undefined,
      diskDigest: undefined,
      intent: undefined,
      error: undefined,
      confirm: false,
    },
  })

  const setState = (change: Partial<ArtifactState>) =>
    write((draft) => {
      Object.assign(draft, change)
    })

  const candidate = createMemo(
    () => {
      props.session.server.connected
      props.session.server.attempt

      if (!stored.value) return
      const session = data().session.get(props.session.id)

      if (
        !session ||
        (session.mode !== "work" &&
          !session.workContract?.output?.artifact &&
          !stored.value.messageID &&
          !stored.value.lockedMessageID)
      )
        return

      const messages = data().session.message.list(props.session.id)
      const latestMessage = messages.findLast(hasAssistantText)
      const lockedMessageID = stored.value.lockedMessageID

      const lockedMessage = lockedMessageID
        ? messages.find((item) => item.id === lockedMessageID && hasAssistantText(item))
        : undefined

      const candidateMessage = lockedMessage ?? latestMessage

      if (candidateMessage?.type !== "assistant") return
      const message = candidateMessage
      const artifact = session.workContract?.output?.artifact

      return {
        api: props.session.server.client,
        serverID: props.session.server.id,
        attempt: props.session.server.attempt,
        key: JSON.stringify([
          props.session.key,
          props.session.server.attempt,
          session.location.directory,
          message.id,
          message.content,
          message.time.completed,
          message.error,
          session.workContract,
        ]),
        sessionID: session.id,
        directory: session.location.directory,
        messageID: message.id,
        locked: !!lockedMessage,
        latestMessageID: latestMessage?.id,
        hasNewerCandidate: !!lockedMessage && !!latestMessage && latestMessage.id !== lockedMessage.id,
        content: message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(""),
        complete: message.time.completed !== undefined && message.error === undefined,
        contract: session.workContract,
        title: artifact?.title ?? "",
        relativePath: artifact ? [artifact.relativeDir, artifact.filename].filter(Boolean).join("/") : "",
      }
    },
    undefined,
    {
      equals: (prior, next) => {
        if (prior === next) return true

        if (!prior || !next) return false

        return (
          prior.api === next.api &&
          prior.attempt === next.attempt &&
          prior.sessionID === next.sessionID &&
          prior.directory === next.directory &&
          prior.messageID === next.messageID &&
          prior.locked === next.locked &&
          prior.latestMessageID === next.latestMessageID &&
          prior.hasNewerCandidate === next.hasNewerCandidate &&
          prior.content === next.content &&
          prior.complete === next.complete &&
          prior.contract === next.contract &&
          prior.title === next.title &&
          prior.relativePath === next.relativePath
        )
      },
    },
  )

  const owner = () => candidate()?.key

  const draft = (): ArtifactState => {
    if (state.owner === owner()) return state
    const currentCandidate = candidate()
    const saved = stored.value?.messageID === currentCandidate?.messageID ? stored.value : undefined
    const sameSession = state.sessionID === currentCandidate?.sessionID
    const nextRelativePath = saved?.relativePath ?? currentCandidate?.relativePath ?? ""

    const matchingReceipt =
      sameSession && state.receipt && state.receipt.relativePath === nextRelativePath ? state.receipt : undefined

    return {
      owner: owner(),
      sessionID: currentCandidate?.sessionID,
      operation: state.operation,
      title: saved?.title ?? matchingReceipt?.title ?? currentCandidate?.title ?? "",
      relativePath: nextRelativePath,
      pending: state.pending,
      outcome: "candidate",
      receipt: matchingReceipt,
      review: sameSession ? state.review : undefined,
      requireReview: sameSession ? state.requireReview : (currentCandidate?.contract?.requireReview ?? false),
      candidateDigest: undefined,
      diskContent: undefined,
      diskDigest: undefined,
      intent: undefined,
      error: undefined,
      confirm: false,
    }
  }

  const connected = () => props.session.server.connected
  const viewMode = (): ArtifactViewMode => stored.value?.viewMode ?? "rendered"
  const candidateDigest = () => draft().candidateDigest
  const review = () => draft().review
  const requireReview = () => draft().requireReview || !!candidate()?.contract?.requireReview

  const stale = createMemo(() => {
    const currentReview = review()
    const digest = candidateDigest()

    return !!currentReview && !!digest && currentReview.artifactRevision !== digest
  })

  const reviewBlocksApply = createMemo(() => {
    const currentReview = review()
    const isStale = stale()

    if (requireReview()) return !(currentReview?.state === "resolved" && !isStale)

    if (!currentReview) return false

    if (currentReview.state === "fix_requested") return true

    if (currentReview.state === "resolved" && isStale) return true

    return false
  })

  const reviewStateKey = () => {
    if (stale()) return "session.artifact.review.stale"

    const currentReview = review()

    if (!currentReview) return "session.artifact.review.state.none"

    return `session.artifact.review.state.${currentReview.state}`
  }

  const current = (value: NonNullable<ReturnType<typeof candidate>>, token: string) => {
    const server = ctx.servers.get(value.serverID)

    return (
      state.owner === token &&
      server?.client === value.api &&
      server.attempt === value.attempt &&
      server.data.session.get(value.sessionID)?.location.directory === value.directory
    )
  }

  function setViewMode(next: ArtifactViewMode) {
    stored.update((saved) => {
      saved.viewMode = next
    })
  }

  function useLatestCandidate() {
    const value = candidate()

    if (!value) return
    stored.update((saved) => {
      saved.lockedMessageID = undefined
      saved.messageID = value.latestMessageID
    })
  }

  function edit(field: "title" | "relativePath", value: string) {
    lifecycle.read++
    lifecycle.controller?.abort()
    const input = draft()
    stored.update((saved) => {
      saved.messageID = candidate()?.messageID
      saved.title = field === "title" ? value : input.title
      saved.relativePath = field === "relativePath" ? value : input.relativePath
    })
    setState({
      ...input,
      [field]: value,
      receipt: field === "relativePath" ? undefined : input.receipt,
      diskContent: field === "relativePath" ? undefined : input.diskContent,
      diskDigest: field === "relativePath" ? undefined : input.diskDigest,
      intent: undefined,
      outcome: "candidate",
      pending: undefined,
      error: undefined,
      confirm: false,
    })
  }

  async function hydrateStatus() {
    const value = candidate()

    if (ctx.signal.aborted || !lifecycle.active || !value || !props.active || !connected()) return
    const token = value.key
    const statusRead = ++lifecycle.statusRead
    const server = props.session.server
    const client = server.client
    const attempt = server.attempt
    const sessionID = value.sessionID
    const directory = value.directory

    try {
      const status = await server.data.session.artifact.status(sessionID)

      if (
        ctx.signal.aborted ||
        !lifecycle.active ||
        !props.active ||
        statusRead !== lifecycle.statusRead ||
        server.client !== client ||
        server.attempt !== attempt ||
        server.data.session.get(sessionID)?.location.directory !== directory ||
        candidate()?.key !== token
      )
        return

      const currentDraft = draft()
      const nextArtifact = status.artifact
      const pathMatches = !nextArtifact || nextArtifact.relativePath === currentDraft.relativePath
      const sameCandidateReceipt = !!nextArtifact && nextArtifact.messageID === value.messageID

      const adoptFromServer = !!nextArtifact && (pathMatches || (!stored.value?.relativePath && sameCandidateReceipt))

      const adoptReceipt = adoptFromServer ? nextArtifact : currentDraft.receipt

      const nextTitle =
        !stored.value?.title && adoptFromServer && nextArtifact && (!currentDraft.title || sameCandidateReceipt)
          ? nextArtifact.title
          : currentDraft.title

      const nextPath =
        !stored.value?.relativePath &&
        adoptFromServer &&
        nextArtifact &&
        (!currentDraft.relativePath || sameCandidateReceipt)
          ? nextArtifact.relativePath
          : currentDraft.relativePath

      const nextOutcome =
        currentDraft.outcome === "candidate" && adoptReceipt?.status === "missing" && (!nextArtifact || adoptFromServer)
          ? "missing"
          : currentDraft.outcome

      setState({
        ...currentDraft,
        owner: token,
        sessionID,
        title: nextTitle,
        relativePath: nextPath,
        receipt: adoptReceipt,
        review: status.review,
        requireReview: status.requireReview,
        outcome: nextOutcome,
      })
    } catch {
      // Status hydration is best-effort; verify and explicit actions surface errors.
    }
  }

  async function verify() {
    const value = candidate()
    const input = draft()

    if (
      ctx.signal.aborted ||
      !value ||
      !value.complete ||
      !props.active ||
      !connected() ||
      !input.relativePath.trim() ||
      input.pending === "apply"
    )
      return
    const token = value.key
    const path = input.receipt?.relativePath ?? input.relativePath
    const title = input.title
    const relativePath = input.relativePath
    const read = ++lifecycle.read
    lifecycle.controller?.abort()
    const controller = new AbortController()
    lifecycle.controller = controller
    setState({ ...input, pending: "read", error: undefined, confirm: false })

    const stillCurrent = () =>
      !ctx.signal.aborted &&
      lifecycle.active &&
      current(value, token) &&
      props.active &&
      read === lifecycle.read &&
      !controller.signal.aborted &&
      draft().title === title &&
      draft().relativePath === relativePath

    try {
      const bytes = await value.api.file.read(
        { location: { directory: value.directory }, path },
        { signal: controller.signal, headers: { "cache-control": "no-cache" } },
      )

      if (!stillCurrent()) return
      const diskContent = new TextDecoder().decode(bytes)

      const [diskDigest, nextCandidateDigest] = await Promise.all([
        sha256Hex(bytes),
        draft().candidateDigest ?? sha256Hex(value.content),
      ])

      if (!stillCurrent()) return
      const content = new TextEncoder().encode(value.content)
      const applied = bytes.length === content.length && bytes.every((byte, index) => byte === content[index])
      setState({
        pending: undefined,
        outcome: applied ? "applied" : "different",
        confirm: !applied,
        diskContent,
        diskDigest,
        candidateDigest: nextCandidateDigest,
      })
    } catch (error) {
      if (!stillCurrent()) return

      if (isFileNotFoundError(error)) {
        setState({
          pending: undefined,
          diskContent: undefined,
          diskDigest: undefined,
          outcome: input.receipt ? "missing" : "candidate",
        })

        return
      }

      setState({
        pending: undefined,
        diskContent: undefined,
        diskDigest: undefined,
        outcome: "readFailed",
        error: errorMessage(error, ctx.t("session.artifact.error.unknown")),
      })
    }
  }

  async function runReview(
    action:
      | "submit"
      | "approve"
      | "request_changes"
      | "respond_and_reopen"
      | "re_review"
      | "reopen"
      | "reopen_and_approve",
  ) {
    const value = candidate()
    const input = draft()

    if (ctx.signal.aborted || !value || !value.complete || !props.active || !connected() || input.pending) return

    const token = value.key
    const operation = Symbol()
    const server = props.session.server
    const client = server.client
    const attempt = server.attempt
    setState({ ...input, operation, pending: "review", error: undefined })

    const stillActive = () =>
      !ctx.signal.aborted &&
      current(value, token) &&
      state.operation === operation &&
      server.client === client &&
      server.attempt === attempt

    try {
      const digest = input.candidateDigest ?? (await sha256Hex(value.content))

      if (!stillActive()) return

      const applyReview = async (
        transition: "submit" | "approve" | "request_changes" | "respond" | "re_review" | "reopen",
        expectedCandidateDigest: string,
        withMessage: boolean,
      ) =>
        server.data.session.artifact.review({
          sessionID: value.sessionID,
          directory: value.directory,
          action: transition,
          messageID: withMessage ? value.messageID : undefined,
          expectedCandidateDigest,
        })

      let nextReview: WorkReviewReview | undefined

      if (action === "submit" || action === "approve" || action === "request_changes") {
        nextReview = await applyReview(action, digest, true)
      }

      if (action === "respond_and_reopen") {
        const currentRevision = input.review?.artifactRevision ?? digest
        const responded = await applyReview("respond", currentRevision, false)

        if (!stillActive()) return
        nextReview = await applyReview("re_review", responded.artifactRevision, false)
      }

      if (action === "re_review" || action === "reopen") {
        nextReview = await applyReview(action, input.review?.artifactRevision ?? digest, false)
      }

      if (action === "reopen_and_approve") {
        const reopened = await applyReview("reopen", input.review?.artifactRevision ?? digest, false)

        if (!stillActive()) return

        if (reopened.state === "open") nextReview = await applyReview("approve", digest, true)
      }

      if (!stillActive()) return

      const nextState: Partial<ArtifactState> = {
        pending: undefined,
        operation: undefined,
        candidateDigest: digest,
      }

      if (nextReview) nextState.review = nextReview

      setState(nextState)

      if (action === "request_changes") {
        props.screen.composer.addText(
          ctx.t("session.artifact.review.changePrompt", { title: input.title || value.title || "document" }),
        )
      }
    } catch (error) {
      if (!stillActive()) return

      setState({
        pending: undefined,
        operation: undefined,
        error: errorMessage(error, ctx.t("session.artifact.review.error")),
      })
    } finally {
      if (state.operation === operation) setState({ pending: undefined, operation: undefined })
    }
  }

  async function apply(overwrite: boolean) {
    const value = candidate()
    const input = draft()

    if (
      ctx.signal.aborted ||
      !value ||
      !value.complete ||
      !props.active ||
      !connected() ||
      input.pending ||
      reviewBlocksApply() ||
      (overwrite && !input.confirm)
    )
      return

    if (!overwrite && ((input.receipt && input.outcome !== "missing") || input.outcome === "applied")) return

    if (!input.title.trim() || !input.relativePath.trim()) {
      setState({ ...input, outcome: "failed", error: ctx.t("session.artifact.error.required") })

      return
    }

    const token = value.key
    const operation = Symbol()
    const server = props.session.server
    const client = server.client
    const attempt = server.attempt
    setState({ ...input, operation, pending: "apply", error: undefined, confirm: false })

    try {
      const digest = input.candidateDigest ?? (await sha256Hex(value.content))

      if (
        ctx.signal.aborted ||
        !current(value, token) ||
        state.operation !== operation ||
        server.client !== client ||
        server.attempt !== attempt
      )
        return

      const expectedFileDigest = overwrite ? input.diskDigest : undefined
      const expectedReviewRevision = input.review?.artifactRevision

      const intentKey = JSON.stringify([
        token,
        input.title,
        input.relativePath,
        digest,
        overwrite,
        expectedFileDigest ?? null,
        expectedReviewRevision ?? null,
      ])

      const clientIntentID = state.intent?.key === intentKey ? state.intent.id : `intent_${crypto.randomUUID()}`

      setState({
        candidateDigest: digest,
        intent: { key: intentKey, id: clientIntentID },
      })

      const receipt = await server.data.session.artifact.apply({
        sessionID: value.sessionID,
        directory: value.directory,
        messageID: value.messageID,
        expectedContentDigest: digest,
        title: input.title,
        relativePath: input.relativePath,
        overwrite,
        expectedFileDigest,
        expectedReviewRevision,
        clientIntentID,
      })

      if (
        ctx.signal.aborted ||
        !current(value, token) ||
        state.operation !== operation ||
        server.client !== client ||
        server.attempt !== attempt
      )
        return
      // The ACK records a completed write. Only a matching file read grants the applied display state.
      setState({ pending: undefined, operation: undefined, receipt, intent: undefined, outcome: "written" })
    } catch (error) {
      if (
        ctx.signal.aborted ||
        !current(value, token) ||
        state.operation !== operation ||
        server.client !== client ||
        server.attempt !== attempt
      )
        return

      if (isConflictError(error)) {
        setState({
          pending: undefined,
          operation: undefined,
          outcome: "different",
          confirm: true,
          error: errorMessage(error, ctx.t("session.artifact.error.unknown")),
        })
        void verify()

        return
      }

      setState({
        pending: undefined,
        operation: undefined,
        outcome: "failed",
        error: errorMessage(error, ctx.t("session.artifact.error.unknown")),
      })
    } finally {
      if (state.operation === operation) setState({ pending: undefined, operation: undefined })
    }
  }

  // Compute candidate SHA-256 digest asynchronously whenever the candidate changes.
  createKeyed(
    () => candidate(),
    (value) => {
      const token = value.key
      const digestRead = ++lifecycle.digestRead
      void sha256Hex(value.content).then((digest) => {
        if (ctx.signal.aborted || !lifecycle.active || digestRead !== lifecycle.digestRead || !current(value, token))
          return
        setState({ candidateDigest: digest })
      })
    },
  )

  // Hydrate persisted artifact receipt, review, and policy from the server when visible.
  createKeyed(
    () => (props.active && connected() ? candidate() : undefined),
    (value) => {
      void hydrateStatus()
      onCleanup(
        props.session.server.data.listen(({ name, details }) => {
          const eventName: string = name

          if (eventName !== "work.artifact_applied" && eventName !== "session.updated") return
          const parsed = decodeSessionEventData(details.data)

          if (Option.isNone(parsed) || parsed.value.sessionID !== value.sessionID) return
          void hydrateStatus()
        }),
      )
    },
  )

  // File reads follow visibility. A write settles into session memory even after this render goes away.
  createKeyed(
    () =>
      props.active &&
      connected() &&
      state.pending !== "apply" &&
      !(state.owner === owner() && state.outcome === "failed") &&
      candidate(),
    (value) => {
      void verify()
      onCleanup(() => {
        lifecycle.controller?.abort()

        if (state.pending === "read") setState({ pending: undefined })
      })
      onCleanup(
        props.session.server.data.on("filesystem.changed", (event) => {
          if (event.location?.directory !== value.directory) return

          if (
            props.screen.file.resolve(event.data.file) !==
            props.screen.file.resolve(draft().receipt?.relativePath ?? draft().relativePath)
          )
            return
          void verify()
        }),
      )
    },
  )
  onCleanup(() => {
    lifecycle.active = false
    lifecycle.controller?.abort()

    if (state.pending === "read") setState({ pending: undefined })
  })

  const openRelativeFile = (href: string) => {
    const path = draft().receipt?.relativePath ?? draft().relativePath
    const base = path.includes("/") || path.includes("\\") ? getDirectory(path) : ""
    ctx.links.open({ href, base, session: props.session })
  }

  const readImage = (src: string, signal: AbortSignal) => {
    const path = draft().receipt?.relativePath ?? draft().relativePath
    const base = path.includes("/") || path.includes("\\") ? getDirectory(path) : ""
    const resolved = /^([a-z]:)?\//i.test(src) ? src : (resolveRelativePath(base, src) ?? src)

    return parentMarkdown?.readImage?.(resolved, signal) ?? Promise.resolve(undefined)
  }

  const localFileExists = (href: string) => {
    const path = draft().receipt?.relativePath ?? draft().relativePath
    const base = path.includes("/") || path.includes("\\") ? getDirectory(path) : ""

    return untrack(() => ctx.links.exists({ href, base, session: props.session }))
  }

  return (
    <Show when={props.active}>
      <section data-component="work-artifact-panel" aria-label={ctx.t("session.artifact.title")}>
        <div data-slot="artifact-header">
          <h3>{ctx.t("session.artifact.title")}</h3>
          <Show when={candidate()}>
            <SegmentedControl
              role="tablist"
              aria-label={ctx.t("session.artifact.viewMode")}
              value={viewMode()}
              onChange={(next) => {
                if (next === "rendered" || next === "source" || next === "diff") setViewMode(next)
              }}
            >
              <SegmentedControlItem value="rendered" role="tab" aria-selected={viewMode() === "rendered"}>
                {ctx.t("session.artifact.view.rendered")}
              </SegmentedControlItem>
              <SegmentedControlItem value="source" role="tab" aria-selected={viewMode() === "source"}>
                {ctx.t("session.artifact.view.source")}
              </SegmentedControlItem>
              <SegmentedControlItem value="diff" role="tab" aria-selected={viewMode() === "diff"}>
                {ctx.t("session.artifact.view.diff")}
              </SegmentedControlItem>
            </SegmentedControl>
          </Show>
        </div>
        <Show when={candidate()} fallback={<p data-slot="artifact-status">{ctx.t("session.artifact.empty")}</p>}>
          {(value) => (
            <>
              <div data-slot="artifact-candidate-strip">
                <Badge variant={value().locked ? "accent" : "neutral"}>
                  {ctx.t(value().locked ? "session.artifact.candidate.locked" : "session.artifact.candidate.latest")}
                </Badge>
                <Show when={value().hasNewerCandidate}>
                  <span data-slot="artifact-candidate-note">{ctx.t("session.artifact.candidate.newerAvailable")}</span>
                </Show>
                <Show when={value().locked}>
                  <Button type="button" size="small" variant="ghost" onClick={useLatestCandidate}>
                    {ctx.t("session.artifact.useLatest")}
                  </Button>
                </Show>
              </div>
              <div
                data-slot="artifact-preview"
                data-view={viewMode()}
                tabIndex={0}
                aria-label={ctx.t("session.artifact.preview")}
              >
                <Switch>
                  <Match when={viewMode() === "rendered"}>
                    <MarkdownProvider
                      readImage={readImage}
                      openLocalFile={(href) => openRelativeFile(href)}
                      localFileExists={localFileExists}
                    >
                      <Markdown
                        text={value().content}
                        cacheKey={`work-artifact:${value().sessionID}:${value().messageID}:${candidateDigest() ?? ""}`}
                      />
                    </MarkdownProvider>
                  </Match>
                  <Match when={viewMode() === "source"}>
                    <Dynamic
                      component={fileComponent}
                      mode="text"
                      file={{
                        name: draft().relativePath || "artifact.md",
                        contents: value().content,
                        cacheKey: `work-artifact-source:${value().sessionID}:${value().messageID}:${candidateDigest() ?? ""}`,
                      }}
                      media={{ mode: "off" }}
                      class="select-text"
                    />
                  </Match>
                  <Match when={viewMode() === "diff"}>
                    <Show
                      when={
                        draft().diskContent !== undefined && draft().diskContent !== value().content
                          ? draft().diskContent
                          : undefined
                      }
                      fallback={
                        <p data-slot="artifact-diff-empty">
                          {ctx.t(
                            draft().diskContent === undefined
                              ? "session.artifact.diff.noFile"
                              : "session.artifact.diff.matches",
                          )}
                        </p>
                      }
                    >
                      {(diskContent) => (
                        <Dynamic
                          component={fileComponent}
                          mode="diff"
                          before={{
                            name: draft().receipt?.relativePath ?? draft().relativePath,
                            contents: diskContent(),
                            cacheKey: `work-artifact-before:${value().sessionID}:${draft().relativePath}:${draft().diskDigest ?? ""}`,
                          }}
                          after={{
                            name: draft().receipt?.relativePath ?? draft().relativePath,
                            contents: value().content,
                            cacheKey: `work-artifact-after:${value().sessionID}:${value().messageID}:${candidateDigest() ?? ""}`,
                          }}
                          diffStyle="unified"
                          media={{ mode: "off" }}
                        />
                      )}
                    </Show>
                  </Match>
                </Switch>
              </div>
              <div data-slot="artifact-review" role="group" aria-label={ctx.t("session.artifact.review.title")}>
                <div data-slot="artifact-review-header">
                  <strong>{ctx.t("session.artifact.review.title")}</strong>
                  <div data-slot="artifact-review-badges">
                    <Badge variant={requireReview() ? "accent" : "neutral"}>
                      {ctx.t(
                        requireReview()
                          ? "session.artifact.review.policy.required"
                          : "session.artifact.review.policy.optional",
                      )}
                    </Badge>
                    <Badge variant={review()?.state === "resolved" && !stale() ? "accent" : "neutral"}>
                      {ctx.t(reviewStateKey())}
                    </Badge>
                  </div>
                </div>
                <Show when={stale()}>
                  <p data-slot="artifact-review-stale">{ctx.t("session.artifact.review.stale")}</p>
                </Show>
                <Show when={reviewBlocksApply()}>
                  <p data-slot="artifact-review-blocked">{ctx.t("session.artifact.review.blocked")}</p>
                </Show>
                <div data-slot="artifact-actions">
                  <Show when={!review()}>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      onClick={() => void runReview("submit")}
                      disabled={!connected() || !value().complete || !!draft().pending}
                    >
                      {ctx.t("session.artifact.review.submit")}
                    </Button>
                  </Show>
                  <Show when={review()?.state === "open"}>
                    <Button
                      type="button"
                      size="small"
                      variant="contrast"
                      onClick={() => void runReview("approve")}
                      disabled={!connected() || !value().complete || !!draft().pending}
                    >
                      {ctx.t("session.artifact.review.approve")}
                    </Button>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      onClick={() => void runReview("request_changes")}
                      disabled={!connected() || !value().complete || !!draft().pending}
                    >
                      {ctx.t("session.artifact.review.requestChanges")}
                    </Button>
                  </Show>
                  <Show when={review()?.state === "fix_requested"}>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      onClick={() => void runReview("respond_and_reopen")}
                      disabled={!connected() || !value().complete || !!draft().pending}
                    >
                      {ctx.t("session.artifact.review.respondAndReopen")}
                    </Button>
                  </Show>
                  <Show when={review()?.state === "responded"}>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      onClick={() => void runReview("re_review")}
                      disabled={!connected() || !value().complete || !!draft().pending}
                    >
                      {ctx.t("session.artifact.review.reReview")}
                    </Button>
                  </Show>
                  <Show when={review()?.state === "resolved"}>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      onClick={() => void runReview("reopen")}
                      disabled={!connected() || !value().complete || !!draft().pending}
                    >
                      {ctx.t("session.artifact.review.reopen")}
                    </Button>
                    <Show when={stale()}>
                      <Button
                        type="button"
                        size="small"
                        variant="contrast"
                        onClick={() => void runReview("reopen_and_approve")}
                        disabled={!connected() || !value().complete || !!draft().pending}
                      >
                        {ctx.t("session.artifact.review.approveNewVersion")}
                      </Button>
                    </Show>
                  </Show>
                </div>
              </div>
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  void apply(false)
                }}
              >
                <TextField
                  label={ctx.t("session.artifact.documentTitle")}
                  value={draft().title}
                  onChange={(text) => edit("title", text)}
                  disabled={draft().pending === "apply"}
                  required
                />
                <TextField
                  label={ctx.t("session.artifact.path")}
                  description={ctx.t("session.artifact.pathHint")}
                  value={draft().relativePath}
                  onChange={(path) => edit("relativePath", path)}
                  disabled={draft().pending === "apply"}
                  required
                />
                <p data-slot="artifact-status" role="status" aria-live="polite">
                  {ctx.t(
                    !connected()
                      ? "session.artifact.offline"
                      : !value().complete
                        ? "session.artifact.incomplete"
                        : draft().pending === "apply"
                          ? "session.artifact.applying"
                          : draft().pending === "read"
                            ? "session.artifact.checking"
                            : draft().outcome === "readFailed" && draft().receipt
                              ? "session.artifact.status.writtenUnverified"
                              : `session.artifact.status.${draft().outcome}`,
                  )}
                </p>
                <Show when={draft().error}>
                  {(error) => (
                    <p data-slot="artifact-error" role="alert">
                      {error()}
                    </p>
                  )}
                </Show>
                <Show when={draft().confirm}>
                  <div
                    data-slot="artifact-confirm"
                    role="group"
                    aria-label={ctx.t("session.artifact.overwriteConfirm")}
                  >
                    <p>{ctx.t("session.artifact.overwriteConfirm")}</p>
                    <div data-slot="artifact-actions">
                      <Button
                        type="button"
                        size="small"
                        variant="contrast"
                        onClick={() => void apply(true)}
                        disabled={!connected() || !value().complete || !!draft().pending || reviewBlocksApply()}
                      >
                        {ctx.t("session.artifact.overwrite")}
                      </Button>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        onClick={() => setState({ ...draft(), confirm: false })}
                        disabled={!!draft().pending}
                      >
                        {ctx.t("session.artifact.cancel")}
                      </Button>
                    </div>
                  </div>
                </Show>
                <div data-slot="artifact-actions">
                  <Button
                    type="submit"
                    size="small"
                    variant="contrast"
                    disabled={
                      !connected() ||
                      !value().complete ||
                      !!draft().pending ||
                      reviewBlocksApply() ||
                      (!!draft().receipt && draft().outcome !== "missing") ||
                      draft().outcome === "applied" ||
                      draft().confirm
                    }
                  >
                    {ctx.t("session.artifact.apply")}
                  </Button>
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    onClick={() => void verify()}
                    disabled={!connected() || !value().complete || !!draft().pending || !draft().relativePath.trim()}
                  >
                    {ctx.t("session.artifact.check")}
                  </Button>
                  <Show when={draft().outcome === "applied"}>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost"
                      onClick={() => {
                        const path = draft().receipt?.relativePath ?? draft().relativePath
                        void props.screen.file.sync(path, { force: true })
                        ctx.links.open({
                          href: path,
                          session: props.session,
                          exact: true,
                        })
                      }}
                    >
                      {ctx.t("session.artifact.open")}
                    </Button>
                  </Show>
                </div>
              </form>
            </>
          )}
        </Show>
      </section>
    </Show>
  )
}

export default WorkArtifactPanel
