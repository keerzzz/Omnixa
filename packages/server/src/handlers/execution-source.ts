import { Bus } from "@omnixa/core/bus"
import { ExecutionSourcePreferences } from "@omnixa/core/execution-source/preferences"
import { ExecutionSourceRegistry } from "@omnixa/core/execution-source/registry"
import { KV } from "@omnixa/core/kv"
import { Plugin } from "@omnixa/core/plugin/service"
import { InvalidRequestError } from "@omnixa/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api"
import { Api } from "../api"
import { requestDirectory, response } from "../location"

export const ExecutionSourceHandler = HttpApiBuilder.group(Api, "server.executionSource", (handlers) =>
  Effect.gen(function* () {
    const kv = yield* KV.Service
    const bus = yield* Bus.Service
    return handlers
      .handle("executionSource.list", () =>
        Effect.gen(function* () {
          yield* Plugin.awaitActivation
          const registry = yield* ExecutionSourceRegistry.Service
          return yield* response(registry.list())
        }),
      )
      .handle("executionSource.discover", (ctx) =>
        Effect.gen(function* () {
          if (["opencode", "builtin:opencode"].includes(ctx.params.sourceID) && !requestDirectory(ctx.request)?.trim())
            return yield* new InvalidRequestError({
              field: "location",
              message: "Select an OpenCode project directory",
            })
          yield* Plugin.awaitActivation
          const registry = yield* ExecutionSourceRegistry.Service
          return yield* response(registry.discover(ctx.params.sourceID, ctx.payload.instanceID)).pipe(
            Effect.mapError((error) => new InvalidRequestError({ message: error.reason, field: "sourceID" })),
          )
        }),
      )
      .handle("executionSource.getPreferences", () =>
        ExecutionSourcePreferences.get(kv).pipe(Effect.map((data) => ({ data }))),
      )
      .handle("executionSource.setPreferences", (ctx) =>
        ExecutionSourcePreferences.set(kv, bus, ctx.payload).pipe(Effect.map((data) => ({ data }))),
      )
      .handle("executionSource.setEnabled", (ctx) =>
        Effect.gen(function* () {
          yield* Plugin.awaitActivation
          const registry = yield* ExecutionSourceRegistry.Service
          const existing = yield* registry.get(ctx.params.sourceID)
          if (!existing) {
            return yield* new InvalidRequestError({
              message: `Execution source not found: ${ctx.params.sourceID}`,
              field: "sourceID",
            })
          }
          if (existing.kind === "builtin" && !ctx.payload.enabled) {
            return yield* new InvalidRequestError({
              message: "The built-in Omnixa execution source cannot be disabled",
              field: "sourceID",
            })
          }
          if (ctx.payload.enabled && existing.capabilities.streaming === "unverified") {
            return yield* new InvalidRequestError({
              message: "Streaming for this execution source has not been verified",
              field: "sourceID",
            })
          }
          yield* registry.setEnabled(ctx.params.sourceID, ctx.payload.enabled)
          return yield* response(registry.list())
        }),
      )
      .handle("executionSource.upsertInstance", (ctx) =>
        Effect.gen(function* () {
          yield* Plugin.awaitActivation
          const registry = yield* ExecutionSourceRegistry.Service
          const existing = yield* registry.get(ctx.params.sourceID)
          if (!existing) {
            return yield* new InvalidRequestError({
              message: `Execution source not found: ${ctx.params.sourceID}`,
              field: "sourceID",
            })
          }
          yield* registry.upsertInstance(ctx.params.sourceID, ctx.payload)
          return yield* response(registry.list())
        }),
      )
      .handle("executionSource.removeInstance", (ctx) =>
        Effect.gen(function* () {
          yield* Plugin.awaitActivation
          const registry = yield* ExecutionSourceRegistry.Service
          yield* registry.removeInstance(ctx.params.sourceID, ctx.params.instanceID)
          return HttpApiSchema.NoContent.make()
        }),
      )
  }),
)
