import { Model } from "@omnixa/core/model"
import { ModelGroup } from "@omnixa/core/model-group"
import { InvalidRequestError, ServiceUnavailableError } from "@omnixa/protocol/errors"
import { ModelListScope } from "@omnixa/protocol/groups/model"
import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { awaitPlugins, response } from "../location"

export const ModelHandler = HttpApiBuilder.group(Api, "server.model", (handlers) =>
  Effect.gen(function* () {
    return handlers
      .handle(
        "model.group.definition.get",
        Effect.fn(function* (ctx) {
          yield* awaitPlugins
          const groups = yield* ModelGroup.Service
          const models = yield* Model.Service
          return yield* response(
            Effect.gen(function* () {
              const read = yield* groups
                .get(ctx.query.groupID)
                .pipe(
                  Effect.mapError(
                    (error) =>
                      new ServiceUnavailableError({ service: "model.group.definition", message: error.message }),
                  ),
                )
              return new ModelGroup.Read({ ...read, defaultSelection: yield* models.selection() })
            }),
          )
        }),
      )
      .handle(
        "model.group.definition.save",
        Effect.fn(function* (ctx) {
          yield* awaitPlugins
          const groups = yield* ModelGroup.Service
          return yield* response(
            groups
              .save(ctx.payload)
              .pipe(
                Effect.mapError((error) =>
                  error._tag === "ConfigProviderFile.InvalidTarget"
                    ? new InvalidRequestError({ message: error.message, field: "target" })
                    : new ServiceUnavailableError({ service: "model.group.definition", message: error.message }),
                ),
              ),
          )
        }),
      )
      .handle(
        "model.group.definition.remove",
        Effect.fn(function* (ctx) {
          yield* awaitPlugins
          const groups = yield* ModelGroup.Service
          return yield* response(
            groups
              .remove(ctx.payload)
              .pipe(
                Effect.mapError((error) =>
                  error._tag === "ConfigProviderFile.InvalidTarget"
                    ? new InvalidRequestError({ message: error.message, field: "target" })
                    : new ServiceUnavailableError({ service: "model.group.definition", message: error.message }),
                ),
              ),
          )
        }),
      )
      .handle(
        "model.list",
        Effect.fn(function* (ctx) {
          yield* awaitPlugins
          const query = new URL(ctx.request.url, "http://localhost").searchParams
          // ParsedSearchParams keeps bracket keys flat while clients emit deepObject.
          const scope = Array.from(query.keys()).some((key) => key.startsWith("scope["))
            ? yield* Schema.decodeUnknownEffect(ModelListScope)({
                providerID: query.get("scope[providerID]"),
                connection: {
                  type: query.get("scope[connection][type]"),
                  id: query.get("scope[connection][id]") ?? undefined,
                  name: query.get("scope[connection][name]") ?? undefined,
                },
              }).pipe(
                Effect.mapError(
                  () => new InvalidRequestError({ message: "Invalid model connection scope", field: "scope" }),
                ),
              )
            : ctx.query.scope
          const models = yield* Model.Service
          return yield* response(models.available(scope))
        }),
      )
      .handle(
        "model.default",
        Effect.fn(function* () {
          yield* awaitPlugins
          const models = yield* Model.Service
          return yield* response(
            models
              .default()
              .pipe(
                Effect.catchTag("ModelGroup.Unavailable", (error) =>
                  Effect.fail(new ServiceUnavailableError({ service: "model.group", message: error.message })),
                ),
              ),
          )
        }),
      )
  }),
)
