import { Model } from "@omnixa/schema/model"
import { ModelSource } from "@omnixa/schema/model-source"
import { Provider } from "@omnixa/schema/provider"
// The existing protocol group export already owns the name ModelGroup.
import { Read, RemoveInput, RemoveResult, SaveInput, SaveResult } from "@omnixa/schema/model-group"
import { Location } from "@omnixa/schema/location"
import { optional } from "@omnixa/schema/schema"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError, ServiceUnavailableError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const ModelListScope = Schema.Struct({
  providerID: Provider.ID,
  connection: ModelSource.ConnectionRef,
}).annotate({ identifier: "Model.ListScope" })

export const ModelGroup = HttpApiGroup.make("server.model")
  .add(
    HttpApiEndpoint.get("model.group.definition.get", "/api/model/group", {
      query: LocationQuery.mapFields((fields) => ({ ...fields, groupID: Model.GroupID.pipe(optional) })),
      success: Location.response(Read),
      error: ServiceUnavailableError,
    }).annotateMerge(locationQueryOpenApi),
  )
  .add(
    HttpApiEndpoint.post("model.group.definition.save", "/api/model/group", {
      query: LocationQuery,
      payload: SaveInput,
      success: Location.response(SaveResult),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error", errors: "all" })
      .annotateMerge(locationQueryOpenApi),
  )
  .add(
    HttpApiEndpoint.delete("model.group.definition.remove", "/api/model/group", {
      query: LocationQuery,
      payload: RemoveInput,
      success: Location.response(RemoveResult),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error", errors: "all" })
      .annotateMerge(locationQueryOpenApi),
  )
  .add(
    HttpApiEndpoint.get("model.list", "/api/model", {
      query: Schema.Struct({ ...LocationQuery.fields, scope: ModelListScope.pipe(optional) }),
      success: Location.response(Schema.Array(Model.Info)),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "model.list",
          summary: "List models",
          description:
            "Retrieve the current snapshot of available models ordered by release date. An explicit scope reads one provider connection without changing the active connection or starting discovery. Omitting scope preserves the default catalog.",
          transform: (operation) => {
            if (!Array.isArray(operation.parameters)) return operation
            return {
              ...operation,
              parameters: operation.parameters.map((parameter) =>
                parameter?.in === "query" && (parameter.name === "location" || parameter.name === "scope")
                  ? { ...parameter, style: "deepObject", explode: true }
                  : parameter,
              ),
            }
          },
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("model.default", "/api/model/default", {
      query: LocationQuery,
      success: Location.response(Schema.UndefinedOr(Model.Info)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "model.default",
          summary: "Get default model",
          description: "Retrieve the model used when a session has no explicit model selection.",
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "model",
      description: "Experimental model routes.",
    }),
  )
