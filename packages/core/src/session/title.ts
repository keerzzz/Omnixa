export * as SessionTitle from "./title.js"

import { isDeepStrictEqual } from "node:util"
import { LLMClient, LLMEvent, Message, SystemPart } from "@omnixa/ai"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { Context, DateTime, Effect, Layer, Stream } from "effect"
import { PluginHooks } from "../plugin/hooks.js"
import { Database } from "../database/database.js"
import { Agent } from "../agent.js"
import { Bus } from "../bus.js"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { isExactRootFallback } from "@omnixa/util/session-title-fallback"
import { llmClient } from "../effect/app-node-platform.js"
import { ExecutionSourceStore } from "../execution-source/store.js"
import { SessionContext } from "./context.js"
import { SessionEvent } from "./event.js"
import { SessionHistory } from "./history.js"
import { SessionGoal } from "./goal.js"
import type { SessionRunnerModel } from "./runner/model.js"
import { notebookBinding } from "./notebook-execution.js"
import { SessionSchema } from "./schema.js"
import { SessionUsage } from "./usage.js"
import { SessionStore } from "./store.js"
import { Model } from "../model.js"
import { ModelResolver } from "../model-resolver.js"
import { sameModel } from "./error.js"

const MAX_LENGTH = 100
const MAX_CONTEXT_LENGTH = 8_000
const MAX_FIRST_MESSAGE_LENGTH = 2_000
const sequenceChanged = Symbol("Session sequence changed")

type Trigger = "automatic" | "explicit"

export interface Interface {
  /** Automatic generation only names untitled roots. Explicit requests may regenerate an existing title. */
  readonly generate: (sessionID: SessionSchema.ID, trigger?: Trigger) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/SessionTitle") {}

const truncate = (value: string) => (value.length <= MAX_LENGTH ? value : `${value.slice(0, MAX_LENGTH - 3)}...`)
export const isUntitled = (session: SessionSchema.Info) =>
  isExactRootFallback({
    title: session.title,
    time: { created: DateTime.toEpochMillis(session.time.created) },
  })

type Target = {
  readonly bus: Bus.Interface
  readonly db: Database.Interface["db"]
  readonly store: SessionStore.Interface
  readonly session: SessionSchema.Info
}

// Session titles can appear in system notifications. Keep prompts and free-form source metadata out of them.
const sourceNames = new Map([
  [ExecutionSource.BuiltinID, "Omnixa"],
  ["codex", "Codex"],
  ["claude-code", "Claude Code"],
  ["opencode", "OpenCode"],
  ["agy", "Antigravity CLI"],
])

export const saveSourceTitle = Effect.fn("SessionTitle.saveSourceTitle")(function* (
  input: Target & { readonly agents?: Agent.Interface },
  sourceID: ExecutionSource.ID,
) {
  if (!input.agents || !(yield* input.agents.get(Agent.ID.make("title")))) return
  if (input.session.mode === "assistant" && (yield* notebookBinding(input.db, input.session.id))) return
  const created = DateTime.formatIso(input.session.time.created)
  const source = sourceNames.get(sourceID) ?? "External"
  yield* save(input, `${source} · ${created.slice(11, 19)} UTC · ${created.slice(0, 10)}`)
})

/** A concurrent step can advance the session sequence without changing its title. */
const save = Effect.fn("SessionTitle.save")(function* (input: Target, value: string) {
  const sessionID = input.session.id
  const title = truncate(value)
  while (true) {
    const expected = (yield* Bus.latestSequence(input.db, sessionID)) + 1
    const current = yield* input.store.get(sessionID)
    if (!current || current.title !== input.session.title || current.title === title) return
    const saved = yield* input.bus
      .publish(
        SessionEvent.Renamed,
        { sessionID, title },
        { commit: (sequence) => (sequence === expected ? Effect.void : Effect.die(sequenceChanged)) },
      )
      .pipe(
        Effect.as(true),
        Effect.catchDefect((defect) => (defect === sequenceChanged ? Effect.succeed(false) : Effect.die(defect))),
      )
    if (saved) return
  }
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const agents = yield* Agent.Service
    const llm = yield* LLMClient.Service
    const context = yield* SessionContext.Service
    const store = yield* SessionStore.Service
    const db = (yield* Database.Service).db
    const goals = yield* SessionGoal.Service
    const models = yield* Model.Service

    const attempt = Effect.fn("SessionTitle.attempt")(function* (input: {
      readonly session: SessionSchema.Info
      readonly agent: Agent.Info
      readonly text: string
      readonly model: SessionRunnerModel.Resolved
    }) {
      const chunks: string[] = []
      let failed = false
      let usage: SessionUsage.Recorded | undefined
      const recordUsage = Effect.suspend(() =>
        usage
          ? bus.publish(SessionEvent.UsageRecorded, {
              sessionID: input.session.id,
              source: "title",
              ...usage,
            })
          : Effect.void,
      )
      const prepared = yield* context.request.title({
        session: input.session,
        agent: input.agent.id,
        request: input.agent.request,
        model: input.model,
        system: input.agent.system ? [SystemPart.make(input.agent.system)] : [],
        messages: [Message.user(input.text)],
      })
      if (prepared.event.result !== undefined) return prepared.event.result
      if (
        !(yield* ModelResolver.validateSource({
          model: { ...input.model.ref, ...(input.model.connection ? { connection: input.model.connection } : {}) },
          sourceRevision: input.model.sourceRevision,
        }).pipe(
          Effect.provideService(Model.Service, models),
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ))
      )
        return undefined
      const goalAttempts = yield* goals
        .beforeAttempt({ sessionID: input.session.id, kind: "auxiliary" })
        .pipe(Effect.orDie)
      let goalUsage: SessionUsage.Recorded | undefined
      yield* Effect.suspend(() =>
        llm.stream(prepared.request, prepared.options).pipe(
          Stream.runForEach((event) => {
            if (LLMEvent.is.providerError(event)) failed = true
            if (LLMEvent.is.textDelta(event)) chunks.push(event.text)
            if (LLMEvent.is.stepFinish(event)) {
              const step = SessionUsage.record(event.usage, input.model.cost)
              usage = usage ? SessionUsage.add(usage, step) : step
              if (event.usage !== undefined) goalUsage = goalUsage ? SessionUsage.add(goalUsage, step) : step
            }
            return Effect.void
          }),
        ),
      ).pipe(
        PluginHooks.withAttempt(prepared.hooks, input.session.id, input.model.ref.providerID, input.model.connection),
        Effect.catchTag("AI.Error", () =>
          Effect.sync(() => {
            failed = true
          }),
        ),
        Effect.onInterrupt(() => recordUsage.pipe(Effect.asVoid)),
        Effect.ensuring(
          Effect.suspend(() =>
            goals.settleAttempt({ refs: goalAttempts, usage: goalUsage?.tokens }).pipe(Effect.orDie),
          ),
        ),
      )
      yield* recordUsage
      if (failed) return undefined
      return chunks
        .join("")
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line.length > 0)
    })

    const readInput = Effect.fnUntraced(function* (sessionID: SessionSchema.ID, trigger: Trigger) {
      const session = yield* store.get(sessionID)
      if (!session || (trigger === "automatic" && (session.parentID || !isUntitled(session)))) return undefined
      const firstUser = yield* SessionHistory.firstUserMessage(db, session.id)
      if (!firstUser) return undefined
      // External admission can also capture a built-in model. It does not authorize a title request.
      const firstSource =
        firstUser.executionSource?.source ??
        (yield* ExecutionSourceStore.implicitInputSources(db, sessionID, [firstUser.id])).get(firstUser.id)
      const builtin = firstSource === ExecutionSource.BuiltinID
      if (trigger === "automatic" && !builtin) return undefined
      const currentSource = session.executionSource?.source ?? firstSource
      if (trigger === "explicit" && (!builtin || currentSource !== ExecutionSource.BuiltinID)) {
        // Unknown provenance permits only a safe label.
        return { kind: "source", session, source: currentSource ?? ExecutionSource.BuiltinID } as const
      }
      const text = !isUntitled(session)
        ? yield* Effect.gen(function* () {
            const messages = yield* store.context(session.id)
            const implicit = messages.flatMap((message) =>
              message.type === "user" && message.id !== firstUser.id && !message.executionSource ? [message.id] : [],
            )
            const sources = yield* ExecutionSourceStore.implicitInputSources(db, sessionID, implicit)
            const original = `Original request:\n${firstUser.text.slice(0, MAX_FIRST_MESSAGE_LENGTH)}`
            const recent = messages
              .flatMap((message) => {
                if (message.type === "user") {
                  const source = message.executionSource?.source ?? sources.get(message.id)
                  if (message.id === firstUser.id || source !== ExecutionSource.BuiltinID) return []
                  return [`User: ${message.text.trim()}`]
                }
                if (message.type !== "assistant" || message.executionMeta) return []
                const text = message.content
                  .flatMap((part) => (part.type === "text" ? [part.text.trim()] : []))
                  .filter(Boolean)
                  .join("\n")
                return text ? [`Assistant: ${text}`] : []
              })
              .join("\n\n")
            if (!recent) return original
            const prefix = `${original}\n\nRecent conversation:\n`
            return `${prefix}${recent.slice(-(MAX_CONTEXT_LENGTH - prefix.length))}`
          }).pipe(Effect.orElseSucceed(() => firstUser.text))
        : firstUser.text
      const attempts = firstUser.selection
        ? []
        : (yield* store
            .messages({ sessionID, type: "assistant", order: "asc" })
            .pipe(Effect.orElseSucceed(() => []))).flatMap((message) =>
            message.type === "assistant" && message.origin?.kind === "step" && message.origin.sessionID === sessionID
              ? (message.attempts ?? []).filter((attempt) => attempt.resultAnchorInputID === firstUser.id)
              : [],
          )
      const proof = attempts[0]
      // Missing legacy input facts never authorize borrowing a later Session default.
      const intent =
        firstUser.selection ??
        (proof?.sourceRevision !== undefined &&
        !Model.Selection.isGroup(proof.selection) &&
        attempts.some((attempt) => attempt.terminal?.outputStarted) &&
        attempts.every(
          (attempt) =>
            !Model.Selection.isGroup(attempt.selection) &&
            attempt.sourceRevision === proof.sourceRevision &&
            sameModel(
              { ...attempt.model, connection: attempt.connection },
              { ...proof.model, connection: proof.connection },
            ),
        )
          ? { model: { ...proof.model, connection: proof.connection }, sourceRevision: proof.sourceRevision }
          : undefined)
      return { kind: "request", session, text, intent } as const
    })

    const generate = Effect.fn("SessionTitle.generate")(function* (
      sessionID: SessionSchema.ID,
      trigger: Trigger = "explicit",
    ) {
      // A reverted input ID can be reused. Read its text, dispatch and legacy attempts in one snapshot.
      const input = yield* db.transaction(() => readInput(sessionID, trigger)).pipe(Effect.orDie)
      if (!input) return
      const session = input.session
      if (input.kind === "source") {
        yield* saveSourceTitle({ bus, db, store, session, agents }, input.source)
        return
      }
      const selection = yield* context.selectTitle(session, input.intent)
      if (!selection) return
      const title =
        (yield* attempt({ session, agent: selection.agent, text: input.text, model: selection.selected })) ??
        (selection.primary && !isDeepStrictEqual(selection.selected.ref, selection.primary.ref)
          ? yield* attempt({ session, agent: selection.agent, text: input.text, model: selection.primary })
          : undefined)
      if (!title) return
      yield* save({ bus, db, store, session }, title)
    })
    return Service.of({ generate })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    Bus.node,
    Agent.node,
    llmClient,
    SessionContext.node,
    SessionStore.node,
    Database.node,
    SessionGoal.node,
    Model.node,
  ],
})
