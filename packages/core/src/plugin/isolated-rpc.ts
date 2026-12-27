export * as IsolatedRpc from "./isolated-rpc"

import type { Plugin } from "@omnixa/plugin/effect"
import type { RpcHandlers } from "@omnixa/plugin/effect/rpc"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import type { ErrorFactory, ErrorMap } from "@omnixa/schema/rpc"
import { Effect, Exit, JsonSchema, Schema, SchemaRepresentation } from "effect"
import { Rpc } from "../rpc"
import { IsolatedSession } from "./isolated-session"

type Method = {
  input: Schema.Codec<PluginHostProtocol.Json>
  output: Schema.Codec<PluginHostProtocol.Json>
  errors: ErrorMap
}
type Definition = {
  id: string
  methods: Record<string, Method> & { readonly events?: never }
  events: Record<string, { schema: Schema.Codec<PluginHostProtocol.JsonObject> }>
}
export interface Input {
  /** Must be PluginHost.forPlugin(serverID, producer, owner), never an unowned generic context. */
  readonly context: Pick<Plugin.Context, "rpc">
  readonly registration: PluginHostProtocol.Registration
  readonly session: Pick<ReturnType<typeof IsolatedSession.create>, "callback" | "active" | "phase">
  readonly owner: Rpc.Owner
  readonly signal?: AbortSignal
  readonly host?: readonly IsolatedSession.HostOperation[]
  readonly operations?: (method: string) => readonly IsolatedSession.HostOperation[]
}

/** Registers the trusted proxy in the existing plugin activation Scope and reuses Core validation. */
export const registerRpc = Effect.fn("IsolatedRpc.register")(function* (input: Input) {
  const compiled = yield* Effect.try({
    try: () => decode(input.registration, input.owner),
    catch: () => new Error("unsupported_rpc_definition"),
  })
  if (!current(input, true)) return yield* Effect.fail(new Error("isolated_registration_unavailable"))
  const handlers: RpcHandlers<Definition> = Object.fromEntries(
    Object.entries(compiled.definition.methods).map(([name, method]) => [
      name,
      (value: PluginHostProtocol.Json, call: { error: ErrorFactory<Method> }) =>
        Effect.suspend(() => {
          // Core already checked its selected entry and guard; this check is adjacent to the framed send.
          if (!current(input)) return Effect.die(Rpc.isolatedUnavailable(true))
          return Effect.tryPromise({
            try: (signal) =>
              input.session.callback(compiled.callbacks[name], value, {
                signal,
                host: input.operations?.(name) ?? input.host,
                rpc: { rpcID: compiled.definition.id, method: name },
              }),
            catch: (error) => error,
          }).pipe(
            Effect.catch((error) => {
              if (
                error instanceof IsolatedSession.RemoteError &&
                !error.type.startsWith("rpc.") &&
                Object.hasOwn(method.errors, error.type)
              )
                return Effect.fail(call.error(error.type, "Isolated operation failed", error.data))
              if (error instanceof IsolatedSession.Unavailable)
                return Effect.die(Rpc.isolatedUnavailable(error.code === "stale_target"))
              // A child cannot select a system failure type or transmit its message/stack as a host error.
              return Effect.die(new Error("isolated_rpc_failed"))
            }),
          )
        }),
    ]),
  )
  const registration = yield* input.context.rpc.register(compiled.definition, handlers)
  if (!current(input, true)) {
    yield* registration.dispose
    return yield* Effect.fail(new Error("isolated_registration_unavailable"))
  }
  return {
    dispose: registration.dispose,
    emit: (request: PluginHostProtocol.JsonObject) =>
      Effect.suspend(() => {
        if (!current(input)) return Effect.fail(new Error("isolated_rpc_unavailable"))
        const name = request.name
        if (
          Object.keys(request).some((key) => !["name", "data"].includes(key)) ||
          typeof name !== "string" ||
          !Object.hasOwn(compiled.definition.events, name)
        )
          return Effect.fail(new Error("unsupported_rpc_event"))
        const data = request.data
        if (data === null || typeof data !== "object" || Array.isArray(data))
          return Effect.fail(new Error("invalid_rpc_event"))
        return registration.events.emit(name, data).pipe(Effect.mapError(() => new Error("invalid_rpc_event")))
      }),
  }
})

function current(input: Input, registering = false) {
  return (
    !input.signal?.aborted &&
    (registering ? input.session.phase() === "active" : input.session.active()) &&
    input.owner.active() &&
    input.owner.managedPackage !== undefined &&
    input.owner.managedPackage.current()
  )
}

function decode(registration: PluginHostProtocol.Registration, owner: Rpc.Owner) {
  if (registration.kind !== "rpc" || !owner.managedPackage) throw new Error("unsupported_rpc_definition")
  const definition = registration.definition
  fields(definition, ["id", "methods", "callbacks"], ["events"])
  const id = name(definition.id)
  if (id !== owner.pluginID && !id.startsWith(owner.pluginID + ".") && id !== owner.managedPackage.managementRpc)
    throw new Error("rpc_namespace")
  const methods = object(definition.methods)
  const mapping = object(definition.callbacks)
  const names = Object.keys(methods)
  if (
    !names.length ||
    names.length > 128 ||
    Object.keys(mapping).length !== names.length ||
    names.some((key) => !Object.hasOwn(mapping, key)) ||
    registration.callbackIDs.length !== names.length
  )
    throw new Error("rpc_callback_binding")
  const callbacks = Object.fromEntries(
    names.map((key) => {
      name(key)
      if (key === "events") throw new Error("rpc_reserved_method")
      const id = name(mapping[key])
      if (!registration.callbackIDs.includes(id)) throw new Error("rpc_callback_binding")
      return [key, id]
    }),
  )
  if (new Set(Object.values(callbacks)).size !== names.length) throw new Error("rpc_callback_binding")
  const compiled: Definition = {
    id,
    methods: Object.fromEntries(
      names.map((key) => {
        const method = object(methods[key])
        fields(method, ["input", "output"], ["errors"])
        // SAFETY: Each key is validated below and reserved rpc.* names are rejected before registration.
        // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
        const errors = Object.fromEntries(
          Object.entries(method.errors === undefined ? {} : object(method.errors)).map(([type, value]) => {
            name(type)
            if (type.startsWith("rpc.")) throw new Error("rpc_reserved_error")
            return [type, compileJsonSchema(value)]
          }),
        ) as ErrorMap
        return [key, { input: compileJsonSchema(method.input), output: compileJsonSchema(method.output), errors }]
      }),
    ),
    events: Object.fromEntries(
      Object.entries(definition.events === undefined ? {} : object(definition.events)).map(([key, value]) => {
        name(key)
        const schema = object(value)
        fields(schema, ["schema"])
        if (object(schema.schema).type !== "object") throw new Error("rpc_event_object_required")
        const accepts = Schema.decodeUnknownExit(compileJsonSchema(schema.schema))
        return [
          key,
          {
            schema: Schema.declare<PluginHostProtocol.JsonObject>(
              (value): value is PluginHostProtocol.JsonObject =>
                value !== null && typeof value === "object" && !Array.isArray(value) && Exit.isSuccess(accepts(value)),
            ),
          },
        ]
      }),
    ),
  }
  return { definition: compiled, callbacks }
}

/**
 * Finite JSON Schema subset shared by isolated RPC and Tool boundaries.
 * Unknown validation keywords are rejected before Effect imports the document.
 */
export function compileJsonSchema(input: PluginHostProtocol.Json): Schema.Codec<PluginHostProtocol.Json> {
  const source = structuredClone(input)
  validateSchema(source)
  const compiled = Schema.make<Schema.Codec<unknown>>(
    SchemaRepresentation.fromJsonSchemaDocument(JsonSchema.fromSchemaDraft2020_12(object(source))).ast,
  )
  const accepts = Schema.decodeUnknownExit(compiled, { onExcessProperty: "error" })
  return Schema.declare<PluginHostProtocol.Json>((value): value is PluginHostProtocol.Json => {
    try {
      PluginHostProtocol.assertJson(value)
      return Exit.isSuccess(accepts(value))
    } catch {
      return false
    }
  })
}

function validateSchema(input: PluginHostProtocol.Json, depth = 0) {
  if (depth > 24) throw new Error("schema_depth")
  const schema = object(input)
  const annotations = ["$schema", "title", "description"]
  const keys = [
    ...annotations,
    "type",
    "properties",
    "required",
    "additionalProperties",
    "items",
    "minItems",
    "maxItems",
    "minLength",
    "maxLength",
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "enum",
    "const",
    "anyOf",
  ]
  if (Object.keys(schema).some((key) => !keys.includes(key))) throw new Error("unsupported_schema_keyword")
  for (const key of annotations)
    if (schema[key] !== undefined && typeof schema[key] !== "string") throw new Error("invalid_schema_annotation")
  if (schema.$schema !== undefined && schema.$schema !== "https://json-schema.org/draft/2020-12/schema")
    throw new Error("unsupported_schema_dialect")
  if (
    schema.type !== undefined &&
    (typeof schema.type !== "string" ||
      !["null", "boolean", "string", "number", "integer", "object", "array"].includes(schema.type))
  )
    throw new Error("unsupported_schema_type")
  if (schema.anyOf !== undefined) {
    if (
      !Array.isArray(schema.anyOf) ||
      !schema.anyOf.length ||
      schema.anyOf.length > 32 ||
      Object.keys(schema).some((key) => ![...annotations, "anyOf"].includes(key))
    )
      throw new Error("unsupported_schema_union")
    schema.anyOf.forEach((value) => validateSchema(value, depth + 1))
  }
  if (schema.const !== undefined && !primitive(schema.const)) throw new Error("unsupported_schema_literal")
  if (
    schema.enum !== undefined &&
    (!Array.isArray(schema.enum) ||
      !schema.enum.length ||
      schema.enum.length > 128 ||
      schema.enum.some((value) => !primitive(value)) ||
      new Set(schema.enum.map((value) => JSON.stringify(value))).size !== schema.enum.length)
  )
    throw new Error("unsupported_schema_enum")
  for (const key of ["properties", "required", "additionalProperties"])
    if (schema[key] !== undefined && schema.type !== "object") throw new Error("schema_type_required")
  if (schema.properties !== undefined)
    Object.entries(object(schema.properties)).forEach(([key, value]) => {
      name(key)
      validateSchema(value, depth + 1)
    })
  if (
    schema.required !== undefined &&
    (!Array.isArray(schema.required) ||
      new Set(schema.required).size !== schema.required.length ||
      schema.required.some(
        (key) => typeof key !== "string" || !schema.properties || !Object.hasOwn(object(schema.properties), key),
      ))
  )
    throw new Error("invalid_schema_required")
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== "boolean") {
    if (schema.properties && Object.keys(object(schema.properties)).length)
      throw new Error("unsupported_schema_record_intersection")
    validateSchema(schema.additionalProperties, depth + 1)
  }
  if (schema.items !== undefined) {
    if (schema.type !== "array") throw new Error("schema_type_required")
    validateSchema(schema.items, depth + 1)
  }
  for (const [type, bounds] of [
    ["string", ["minLength", "maxLength"]],
    ["array", ["minItems", "maxItems"]],
  ] as const)
    for (const key of bounds) {
      const value = schema[key]
      if (
        value !== undefined &&
        (schema.type !== type || typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
      )
        throw new Error("invalid_schema_bound")
    }
  for (const key of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"]) {
    const value = schema[key]
    if (
      value !== undefined &&
      ((schema.type !== "number" && schema.type !== "integer") || typeof value !== "number" || !Number.isFinite(value))
    )
      throw new Error("invalid_schema_bound")
  }
}

function primitive(value: PluginHostProtocol.Json) {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
}
function object(value: PluginHostProtocol.Json | undefined): PluginHostProtocol.JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_rpc_definition")
  return value
}
function fields(value: PluginHostProtocol.JsonObject, required: readonly string[], optional: readonly string[] = []) {
  if (
    required.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some((key) => ![...required, ...optional].includes(key))
  )
    throw new Error("invalid_rpc_definition")
}
function name(value: PluginHostProtocol.Json | undefined) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 128 ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    ["__proto__", "constructor", "prototype"].includes(value)
  )
    throw new Error("invalid_rpc_name")
  return value
}
