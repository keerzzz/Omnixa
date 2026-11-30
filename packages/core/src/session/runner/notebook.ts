import { LanguageModel, LLM } from "@omnixa/ai"
import { Agent } from "@omnixa/schema/agent"
import { and, eq } from "drizzle-orm"
import { Effect, Option, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { isDeepStrictEqual } from "node:util"
import { ASSISTANT_ORCHESTRATOR } from "../../product-mode-agent-policy"
import type { Bus } from "../../bus"
import type { Database } from "../../database/database"
import { sameModel, StepFailedError } from "../error"
import { SessionInbox } from "../inbox"
import { SessionInputResult } from "../input-result"
import { SessionMessage } from "../message"
import { citationLookup } from "../notebook-citations"
import { notebookTask, notebookExecutionUnavailable } from "../notebook-execution"
import type { notebookModel } from "../notebook-model"
import type { NotebookExecutionTarget, NotebookResearchRunTable } from "../notebook.sql"
import type { SessionSchema } from "../schema"
import { SessionMessageTable } from "../sql"
import type { SessionStep } from "./step"

const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

function blocked() {
  return new StepFailedError({
    error: { type: "notebook.restricted_execution_unavailable", message: notebookExecutionUnavailable },
  })
}

function sameTarget(a: NotebookExecutionTarget, b: NotebookExecutionTarget) {
  return (
    a.location.directory === b.location.directory &&
    a.location.workspaceID === b.location.workspaceID &&
    sameModel(a.model, b.model) &&
    a.baseURL === b.baseURL &&
    a.apiModelID === b.apiModelID
  )
}

/** One existing Session Step, without ordinary history, prompt hooks, tool selection, title or compaction. */
export const runNotebookResearch = Effect.fn("SessionRunner.notebookResearch")(function* (input: {
  db: Database.Interface["db"]
  bus: Bus.Interface
  bound: typeof NotebookResearchRunTable.$inferSelect
  session: SessionSchema.Info
  selectModel: Effect.Effect<Effect.Success<typeof notebookModel>>
  steps: Effect.Success<typeof SessionStep.make>
  reconcile: Effect.Effect<void>
  isClosed: () => boolean
}) {
  const bound = input.bound
  const target = bound.ask_target
  const task = notebookTask(bound.kind, bound.studio_format)
  if (!task || !target) return yield* blocked()
  if (target.cancelled) return undefined
  yield* SessionInbox.promoteBoundUser(input.db, input.bus, bound.session_id, bound.input_id)
  const receipt = yield* SessionInputResult.read(input.db, { sessionID: bound.session_id, inputID: bound.input_id })
  if (["missing", "completed", "failed", "interrupted"].includes(receipt.status)) return undefined
  if (
    receipt.status !== "processing" ||
    receipt.sharedInputs?.length !== 1 ||
    receipt.sharedInputs[0] !== bound.input_id
  )
    return yield* blocked()
  // A crash after physical admission is ambiguous: settle the interrupted attempt; never fire a second one.
  const prior = yield* input.db
    .select({ id: SessionMessageTable.id })
    .from(SessionMessageTable)
    .where(and(eq(SessionMessageTable.session_id, bound.session_id), eq(SessionMessageTable.type, "assistant")))
    .get()
    .pipe(Effect.orDie)
  if (prior) {
    yield* input.reconcile
    return yield* blocked()
  }
  const route = yield* input.selectModel
  if (!route || !sameTarget(route.target, target) || !sameModel(input.session.model, target.model))
    return yield* blocked()
  const envelope = (content: string) => ({
    model: target.apiModelID,
    messages: [
      { role: "system", content: task.instructions },
      { role: "user", content },
    ],
    stream: true,
    stream_options: { include_usage: true },
  })
  let sent = false
  let received = false
  const outcome = yield* input.steps.attempt({
    sessionID: bound.session_id,
    assistantMessageID: SessionMessage.ID.create(),
    resultAnchorInputID: bound.input_id,
    agent: input.session.agent ?? Agent.ID.make(ASSISTANT_ORCHESTRATOR),
    model: route.runtime,
    isLocationClosed: input.isClosed,
    notebookReceived: () => received,
    prepared: {
      // Keep the material out of general-purpose request objects, including instrumented or replaced clients.
      request: LLM.request({
        model: LanguageModel.update(route.runtime.model, {
          compatibility: Object.assign({}, route.runtime.model.compatibility, { supportsStore: false }),
        }),
        system: task.instructions,
        prompt: task.title,
      }),
      options: {
        http: (request, forward) =>
          Effect.gen(function* () {
            if (
              sent ||
              request.method !== "POST" ||
              request.url !== `${target.baseURL}/chat/completions` ||
              request.urlParams.params.length ||
              Option.isSome(request.hash) ||
              request.body._tag !== "Uint8Array" ||
              request.headers["content-type"] !== "application/json" ||
              Object.keys(request.headers).some((key) => key !== "content-type" && key !== "content-length")
            )
              return yield* blocked()
            const body = decodeBody(new TextDecoder().decode(request.body.body))
            if (Option.isNone(body) || !isDeepStrictEqual(body.value, envelope(task.title))) return yield* blocked()
            sent = true
            const live = yield* input.selectModel
            if (!live || !sameTarget(live.target, target)) return yield* blocked()
            const resolve = yield* citationLookup(input.db, bound.notebook_id, bound.selected_refs)
            const citations = bound.selected_refs.flatMap(resolve)
            if (
              !citations.length ||
              citations.length !== bound.selected_refs.length ||
              citations.some((c) => c.deleted)
            )
              return yield* blocked()
            const passages = citations.map((c) => c.excerpt)
            const material =
              bound.kind === "ask" ? { question: bound.prompt, passages } : { focus: bound.prompt, passages }
            const wire = JSON.stringify(envelope(JSON.stringify(material)))
            if (Buffer.byteLength(wire) > 64 * 1024) return yield* blocked()
            const response = yield* forward(HttpClientRequest.bodyText(request, wire, "application/json")).pipe(
              Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error", credentials: "omit" }),
              Effect.provideService(HttpClient.TracerPropagationEnabled, false),
            )
            received = response.status === 200
            return response
          }),
      },
      retry: () => Effect.void,
      executeTool: () => Effect.die(blocked()),
    },
    retry: () => Effect.succeed({ retry: false }),
    recoverContinuation: false,
    recoverOverflow: Effect.succeed(false),
  })
  if (outcome._tag !== "Completed" || outcome.needsContinuation) return yield* blocked()
  return undefined
})
