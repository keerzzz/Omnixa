import { Rpc } from "@omnixa/core/rpc"
import { Plugin } from "@omnixa/core/plugin"
import { Location } from "@omnixa/core/location"
import { RpcError, RpcInternalError } from "@omnixa/protocol/errors"
import { Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { HttpServerRequest } from "effect/http"
import { Api } from "../api"
import { MANAGEMENT_EXECUTION_HEADER, ManagementExecution } from "../management-execution"

export const RpcHandler = HttpApiBuilder.group(Api, "server.rpc", (handlers) =>
  handlers.handle("rpc.call", ({ params, payload }) =>
    Effect.gen(function* () {
      yield* Plugin.awaitActivation
      const rpc = yield* Rpc.Service
      // Optional service: an omitted execution authority means the handler was not given the server graph.
      const execution = Option.getOrUndefined(yield* Effect.serviceOption(ManagementExecution))
      // A caller-supplied guard is never the only gate: classification comes from the real registration table.
      const management = yield* rpc.isManagementRpc(params.rpcID)
      const output = yield* Effect.gen(function* () {
        if (!management || execution === undefined) {
          return yield* rpc.call(params.rpcID, params.method, payload.input, payload.managed)
        }
        const authority = execution
        const request = yield* HttpServerRequest.HttpServerRequest
        const location = yield* Location.Service
        const grant = yield* authority.entry({
          token: request.headers[MANAGEMENT_EXECUTION_HEADER],
          input: payload.input,
          rpcID: params.rpcID,
          method: params.method,
          guard: payload.managed,
          location: {
            directory: location.directory,
            workspaceID: location.workspaceID,
            project: location.project,
          },
          rpc,
        })
        // Re-check the lease, target, policy, and registration on the exact selected entry before dispatch.
        return yield* rpc
          .call(params.rpcID, params.method, payload.input, payload.managed, authority.beforeDispatch(grant))
          .pipe(
            Effect.tap(() => authority.finish(grant, true)),
            Effect.onExit((exit) =>
              exit._tag === "Failure" ? authority.finish(grant, false).pipe(Effect.ignore) : Effect.void,
            ),
          )
      })
      return output === undefined ? {} : { output }
    }).pipe(
      Effect.mapError((error) =>
        error.type === "rpc.invalid_output" || error.type === "rpc.internal"
          ? new RpcInternalError({ type: error.type, message: error.message })
          : new RpcError({
              type: error.type,
              message: error.message,
              ...(error.data === undefined ? {} : { data: error.data }),
            }),
      ),
      // Defects outside handler execution are still logged, never echoed to the client.
      Effect.catchDefect((defect) =>
        Effect.logError("rpc call failed", { rpc: params.rpcID, method: params.method, defect }).pipe(
          Effect.andThen(Effect.fail(new RpcInternalError({ type: "rpc.internal", message: "RPC call failed" }))),
        ),
      ),
    ),
  ),
)
