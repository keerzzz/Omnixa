export * as IsolatedHooks from "./isolated-hooks.js"

import { isDeepStrictEqual } from "node:util"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { ModelSource } from "@omnixa/schema/model-source"
import { Permission } from "@omnixa/schema/permission"
import { Tool } from "@omnixa/schema/tool"
import { Effect, Schema } from "effect"
import { PluginHooks } from "./hooks.js"
import type { IsolatedContributions } from "./isolated-contributions.js"
import { IsolatedSession } from "./isolated-session.js"
import type { Producer } from "./service.js"

const strict = { onExcessProperty: "error" } as const
const Message = Schema.NonEmptyString.check(Schema.isMaxLength(512))
const Metadata = Schema.Record(Schema.String, Schema.MutableJson)
const Rejection = Schema.Struct({ message: Message, metadata: Schema.optionalKey(Metadata) })
export const ToolResult = Schema.Struct({
  output: Schema.optionalKey(Schema.MutableJson),
  content: Schema.optionalKey(Schema.Union([Schema.String, Schema.Array(Tool.Content)])),
  metadata: Schema.optionalKey(Metadata),
})
const Before = Schema.Union([
  Schema.Struct({ input: Schema.optionalKey(Schema.MutableJson) }),
  Schema.Struct({ reject: Rejection }),
])
const Completed = Schema.Struct({ result: Schema.optionalKey(ToolResult) })
const Failed = Schema.Struct({ error: Schema.optionalKey(Rejection) })
const Evaluation = Schema.Struct({
  effect: Schema.optionalKey(Permission.Effect),
  message: Schema.optionalKey(Message),
})
const Quota = Schema.Struct({ quota: Schema.optionalKey(ModelSource.Quota) })
const Retry = Schema.Struct({
  decision: Schema.Union([
    Schema.Struct({ retry: Schema.Literal(false) }),
    Schema.Struct({
      retry: Schema.Literal(true),
      delay: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 })),
    }),
  ]),
})
const Definition = Schema.Struct({
  domain: Schema.Literals(["session", "tool", "permission"]),
  name: Schema.String,
  providerID: Schema.optionalKey(Schema.NonEmptyString),
  callbacks: Schema.Struct({ handle: Schema.NonEmptyString }),
})
const unsupported = () => new IsolatedSession.Unavailable("unsupported_capability")
const invalid = () => new IsolatedSession.Unavailable("invalid_hook_response")
const denied = "Isolated permission hook unavailable"
const rejected = () => new Tool.Error({ message: "Isolated tool hook rejected this call" })

export const register = Effect.fn("IsolatedHooks.register")(function* (
  input: IsolatedContributions.Input,
  registration: PluginHostProtocol.Registration,
  hooks: PluginHooks.Interface,
  producer: Producer,
  owner: PluginHooks.AttemptOwner,
  current: () => boolean,
) {
  const definition = yield* Schema.decodeUnknownEffect(
    Definition,
    strict,
  )(registration.definition).pipe(Effect.mapError(unsupported))
  const callbackID = definition.callbacks.handle
  if (
    registration.callbackIDs.length !== 1 ||
    registration.callbackIDs[0] !== callbackID ||
    (definition.providerID !== undefined && definition.domain !== "session")
  )
    return yield* Effect.fail(unsupported())
  const binding = { owner, callbackID }
  const options = definition.providerID ? { providerID: definition.providerID } : undefined

  const call = Effect.fnUntraced(function* (sessionID: string, value: unknown) {
    const attempt = yield* PluginHooks.attemptFor(owner, sessionID)
    if (attempt === null || (!attempt && (!current() || !input.session().active())))
      return yield* Effect.fail(invalid())
    return yield* Effect.tryPromise({
      try: (signal) => {
        PluginHostProtocol.assertJson(value)
        return input
          .session()
          .callback(callbackID, value, { attempt: attempt?.inflight, timeoutMs: 5_000, signal, host: input.host })
      },
      catch: invalid,
    })
  })

  if (definition.domain === "tool" && definition.name === "execute.before")
    return yield* hooks.register(
      "tool",
      "execute.before",
      (event) =>
        call(event.sessionID, event).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Before, strict)),
          Effect.mapError(rejected),
          Effect.flatMap((output) => {
            if ("reject" in output) return Effect.fail(new Tool.Error(output.reject))
            if ("input" in output) event.input = output.input
            return Effect.void
          }),
        ),
      undefined,
      producer,
      binding,
    )
  if (definition.domain === "tool" && definition.name === "execute.after")
    return yield* hooks.register(
      "tool",
      "execute.after",
      (event) =>
        Effect.gen(function* () {
          if (event.status === "completed") {
            const response = yield* call(event.sessionID, event)
            const output = yield* Schema.decodeUnknownEffect(Completed, strict)(response)
            if (output.result) event.result = { ...event.result, ...output.result }
            return
          }
          // A Core error may carry a cause, stack or transport body. None of those cross the process boundary.
          const response = yield* call(event.sessionID, { ...event, error: { message: "Tool failed" } })
          const output = yield* Schema.decodeUnknownEffect(Failed, strict)(response)
          if (output.error) event.error = new Tool.Error(output.error)
        }).pipe(Effect.ignore),
      undefined,
      producer,
      binding,
    )
  if (definition.domain === "permission" && definition.name === "evaluate")
    return yield* hooks.register(
      "permission",
      "evaluate",
      (event) => {
        const value = {
          sessionID: event.sessionID,
          action: event.action,
          resources: event.resources,
          effect: event.effect,
          ...(event.agent === undefined ? {} : { agent: event.agent }),
          ...(event.metadata === undefined ? {} : { metadata: event.metadata }),
          ...(event.source === undefined
            ? {}
            : {
                source:
                  event.source.type === "tool"
                    ? { type: event.source.type, messageID: event.source.messageID, id: event.source.id }
                    : {
                        type: event.source.type,
                        sessionID: event.source.sessionID,
                        operationID: event.source.operationID,
                      },
              }),
          ...(event.message === undefined ? {} : { message: event.message }),
        }
        return call(event.sessionID, value).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Evaluation, strict)),
          Effect.match({
            onFailure: () => {
              event.effect = "deny"
              event.message = denied
            },
            onSuccess: (output) => {
              if (output.effect !== undefined) event.effect = output.effect
              if (output.message !== undefined) event.message = output.message
            },
          }),
        )
      },
      undefined,
      producer,
      binding,
    )
  if (definition.domain === "session" && definition.name === "model.quota")
    return yield* hooks.register(
      "session",
      "model.quota",
      (event) =>
        Effect.gen(function* () {
          const response = yield* call(event.sessionID, {
            sessionID: event.sessionID,
            model: model(event.model),
            ...(event.connection === undefined ? {} : { connection: event.connection }),
            ...(event.quota === undefined ? {} : { quota: event.quota }),
          })
          const output = yield* Schema.decodeUnknownEffect(Quota, strict)(response)
          if (output.quota && isDeepStrictEqual(output.quota.connection, event.connection)) event.quota = output.quota
        }).pipe(Effect.ignore),
      options,
      producer,
      binding,
    )
  if (definition.domain === "session" && definition.name === "retry")
    return yield* hooks.register(
      "session",
      "retry",
      (event) =>
        Effect.gen(function* () {
          const response = yield* call(event.sessionID, {
            sessionID: event.sessionID,
            agent: event.agent,
            model: model(event.model),
            ...(event.connection === undefined ? {} : { connection: event.connection }),
            error: {
              type: event.error.type,
              message: "Model request failed",
              ...(event.error.status === undefined ? {} : { status: event.error.status }),
            },
            attempt: event.attempt,
            decision: event.decision,
          })
          const output = yield* Schema.decodeUnknownEffect(Retry, strict)(response)
          event.decision = output.decision
        }).pipe(Effect.ignore),
      options,
      producer,
      binding,
    )
  return yield* Effect.fail(unsupported())
})

function model(ref: PluginHooks.Domains["session"]["model.quota"]["model"]) {
  return { id: ref.id, providerID: ref.providerID, ...(ref.variant === undefined ? {} : { variant: ref.variant }) }
}
