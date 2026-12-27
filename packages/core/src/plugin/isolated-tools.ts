export * as IsolatedTools from "./isolated-tools.js"

import type { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { Tool } from "@omnixa/schema/tool"
import { Effect, Exit, Schema } from "effect"
import { effectiveName } from "../tool/runtime.js"
import type { IsolatedContributions } from "./isolated-contributions.js"
import { IsolatedHooks } from "./isolated-hooks.js"
import { IsolatedRpc } from "./isolated-rpc.js"
import { IsolatedSession } from "./isolated-session.js"

const name = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/))
const document = Schema.Record(Schema.String, Schema.MutableJson)
const declaration = Schema.Struct({
  op: Schema.Literals(["tool.add", "tool.replace"]),
  name,
  description: Schema.NonEmptyString,
  inputSchema: document,
  outputSchema: Schema.optionalKey(document),
  callbackID: Schema.optionalKey(Schema.NonEmptyString),
  namespace: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/))),
  permission: Schema.optionalKey(Schema.NonEmptyString),
})
const definition = Schema.Struct({
  operations: Schema.NonEmptyArray(
    Schema.Union([declaration, Schema.Struct({ op: Schema.Literal("tool.remove"), name })]),
  ),
  callbacks: Schema.Struct({ execute: Schema.optionalKey(Schema.NonEmptyString) }),
})
const strict = { onExcessProperty: "error" } as const
const fixed = () => new Tool.Error({ message: "Isolated tool failed or is unavailable" })
const ToolFailure = Schema.Struct({
  message: Schema.NonEmptyString.check(Schema.isMaxLength(512)),
  metadata: Schema.optionalKey(Schema.Record(Schema.String, Schema.MutableJson)),
})

/** Retain the portable schema in the advertised Tool definition while using the same compiler as RPC. */
function compile(input: PluginHostProtocol.JsonObject) {
  const schema = Schema.decodeUnknownExit(IsolatedRpc.compileJsonSchema(input))
  return {
    "~standard": {
      version: 1 as const,
      vendor: "omnixa-isolated",
      validate(value: unknown) {
        const result = schema(value)
        return Exit.isSuccess(result)
          ? { value: result.value }
          : { issues: [{ message: "Value does not match tool schema" }] }
      },
      jsonSchema: { input: () => input, output: () => input },
    },
  }
}

export function decode(
  input: IsolatedContributions.Input,
  registration: PluginHostProtocol.Registration,
  current: () => boolean,
) {
  const spec = Schema.decodeUnknownSync(definition, strict)(registration.definition)
  const callback = spec.callbacks.execute
  const executable = spec.operations.some((op) => op.op !== "tool.remove")
  if (
    executable !== Boolean(callback) ||
    (callback
      ? registration.callbackIDs.length !== 1 || registration.callbackIDs[0] !== callback
      : registration.callbackIDs.length)
  )
    throw new IsolatedSession.Unavailable("invalid_contribution")
  return spec.operations.map((operation) => {
    if (operation.op === "tool.remove") return { op: operation.op, id: operation.name }
    if (operation.callbackID !== undefined && operation.callbackID !== callback && operation.callbackID !== "execute")
      throw new IsolatedSession.Unavailable("invalid_contribution")
    const action = operation.permission ?? input.owner.pluginID + ".tool." + operation.name
    if (
      !(action === input.owner.pluginID || action.startsWith(input.owner.pluginID + ".")) ||
      /[*?\x00-\x1f]/.test(action)
    )
      throw new IsolatedSession.Unavailable("invalid_contribution")
    const output = operation.outputSchema ? compile(operation.outputSchema) : undefined
    const tool: Tool.Info = {
      name: operation.name,
      description: operation.description,
      input: compile(operation.inputSchema),
      ...(output ? { output } : {}),
      options: { namespace: operation.namespace, permission: action, codemode: false },
      execute: (value: PluginHostProtocol.Json, context) =>
        Effect.gen(function* () {
          if (!current() || !input.session().active()) return yield* fixed()
          const { sessionID, agent, messageID, id } = context
          yield* input.context.permission
            .assert({
              action,
              sessionID,
              agent,
              resources: [effectiveName(tool)],
              source: { type: "tool", messageID, id },
            })
            .pipe(Effect.mapError(fixed))
          if (!current() || !input.session().active()) return yield* fixed()
          const result = yield* Effect.tryPromise({
            try: (signal) =>
              input
                .session()
                .contribution(
                  registration.contributionID,
                  "execute",
                  { tool: effectiveName(tool), input: value, context: { sessionID, agent, messageID, id } },
                  { signal, host: input.host },
                ),
            catch: (error) => {
              if (!(error instanceof IsolatedSession.RemoteError) || error.type !== "Tool.Error") return fixed()
              const rejection = Schema.decodeUnknownExit(ToolFailure, strict)(error.data)
              return Exit.isSuccess(rejection) ? new Tool.Error(rejection.value) : fixed()
            },
          })
          const decoded = yield* Schema.decodeUnknownEffect(
            IsolatedHooks.ToolResult,
            strict,
          )(result).pipe(Effect.mapError(fixed))
          if ("output" in decoded !== Boolean(output)) return yield* fixed()
          return decoded
        }),
    }
    const id = effectiveName(tool)
    if (id === "execute" || id.length > 128) throw new IsolatedSession.Unavailable("invalid_contribution")
    return { op: operation.op, id, tool }
  })
}
