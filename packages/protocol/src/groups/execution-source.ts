import { ExecutionSource } from "@omnixa/schema/execution-source"
import { Location } from "@omnixa/schema/location"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const ExecutionSourceGroup = HttpApiGroup.make("server.executionSource")
  .add(
    HttpApiEndpoint.get("executionSource.list", "/api/execution-source", {
      query: LocationQuery,
      success: Location.response(Schema.Array(ExecutionSource.CatalogEntry)),
    })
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
    HttpApiEndpoint.post("executionSource.setEnabled", "/api/execution-source/:sourceID/enabled", {
      query: LocationQuery,
      params: { sourceID: ExecutionSource.ID },
      payload: Schema.Struct({ enabled: Schema.Boolean }),
      success: Location.response(Schema.Array(ExecutionSource.CatalogEntry)),
      error: InvalidRequestError,
    })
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
