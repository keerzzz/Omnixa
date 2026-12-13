import { ExecutionSource } from "@omnixa/schema/execution-source"
import { Location } from "@omnixa/schema/location"
import { Context, Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSchema, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

// Middleware is applied per endpoint: display preferences are Server-global and
// must not require Location resolution or plugin activation.
export const makeExecutionSourceGroup = <LocationId extends HttpApiMiddleware.AnyId, LocationService>(
  locationMiddleware: Context.Key<LocationId, LocationService>,
) =>
  HttpApiGroup.make("server.executionSource")
    .add(
      HttpApiEndpoint.get("executionSource.list", "/api/execution-source", {
        query: LocationQuery,
        success: Location.response(Schema.Array(ExecutionSource.CatalogEntry)),
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "executionSource.list",
            summary: "List execution sources",
            description:
              "Retrieve registered execution sources, capabilities, instances, and availability for a Location.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.post("executionSource.discover", "/api/execution-source/:sourceID/discover", {
        query: LocationQuery,
        params: { sourceID: ExecutionSource.ID },
        payload: ExecutionSource.DiscoverInput,
        success: Location.response(ExecutionSource.ModelSnapshot),
        error: InvalidRequestError,
      })
        .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error", errors: "all" })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "executionSource.discover",
            summary: "Read the server CLI model catalog for a connection without enabling it",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.get("executionSource.getPreferences", "/api/execution-source/preferences", {
        success: Schema.Struct({ data: ExecutionSource.Preferences }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "executionSource.getPreferences",
          summary: "Get execution source display preferences",
          description:
            "Retrieve Server-global execution source display preferences shared across Desktop and Web clients.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.post("executionSource.setPreferences", "/api/execution-source/preferences", {
        payload: ExecutionSource.Preferences,
        success: Schema.Struct({ data: ExecutionSource.Preferences }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "executionSource.setPreferences",
          summary: "Update execution source display preferences",
          description:
            "Update Server-global execution source display preferences without altering bound sessions or per-source enabled state.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.post("executionSource.setEnabled", "/api/execution-source/:sourceID/enabled", {
        query: LocationQuery,
        params: { sourceID: ExecutionSource.ID },
        payload: Schema.Struct({ enabled: Schema.Boolean }),
        success: Location.response(Schema.Array(ExecutionSource.CatalogEntry)),
        error: InvalidRequestError,
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "executionSource.setEnabled",
            summary: "Enable or disable an execution source",
            description:
              "Toggle production availability of an execution source across all clients without terminating active runs.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.post("executionSource.upsertInstance", "/api/execution-source/:sourceID/instance", {
        query: LocationQuery,
        params: { sourceID: ExecutionSource.ID },
        payload: ExecutionSource.InstanceDescriptor,
        success: Location.response(Schema.Array(ExecutionSource.CatalogEntry)),
        error: InvalidRequestError,
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "executionSource.upsertInstance",
            summary: "Create or update an execution source connection instance",
            description:
              "Configure a named connection instance storing only non-secret metadata and credential references.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.delete("executionSource.removeInstance", "/api/execution-source/:sourceID/instance/:instanceID", {
        query: LocationQuery,
        params: { sourceID: ExecutionSource.ID, instanceID: Schema.String },
        success: HttpApiSchema.NoContent,
        error: InvalidRequestError,
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "executionSource.removeInstance",
            summary: "Remove an execution source connection instance",
            description: "Delete a custom connection instance descriptor for an execution source.",
          }),
        ),
    )
    .annotateMerge(
      OpenApi.annotations({
        title: "executionSource",
        description: "Pluggable main-session execution source catalog and lifecycle management.",
      }),
    )
