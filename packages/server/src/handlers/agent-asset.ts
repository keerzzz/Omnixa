import { AgentAsset } from "@omnixa/core/agent-asset"
import { AgentAssetService } from "@omnixa/core/agent-asset-service"
import { AgentAssetBridge } from "@omnixa/core/agent/asset-bridge"
import { AssetPlacement } from "@omnixa/core/asset-placement"
import { Flag } from "@omnixa/core/flag/flag"
import { ConflictError, InvalidRequestError } from "@omnixa/protocol/errors"
import { ApplyResult, Info, InvalidEntry, Summary } from "@omnixa/schema/agent-asset"
import { HttpApiBuilder } from "effect/http-api"
import { Effect, Schema } from "effect"
import { Api } from "../api"
import { AssetLocation } from "./asset-location"

export const AgentAssetHandler = HttpApiBuilder.group(Api, "agent-asset", (handlers) =>
  Effect.gen(function* () {
    const scope = yield* AssetLocation.make("Agent")

    return handlers
      .handle("agent-asset.list", ({ query }) =>
        scope.atLocation(
          Effect.gen(function* () {
            const registry = yield* AgentAsset.Service
            yield* registry.reload().pipe(Effect.ignore)
            const search = query.search?.toLowerCase()
            return {
              assets: [...registry.packages().map((item) => item.agent), ...(yield* registry.list())]
                .filter(
                  (asset) =>
                    !search ||
                    asset.name.toLowerCase().includes(search) ||
                    asset.description.toLowerCase().includes(search),
                )
                .map((asset) => {
                  const agent = AgentAssetBridge.agentAssetToAgentInfo(asset)
                  return Schema.decodeUnknownSync(Summary)({
                    ...asset,
                    mode: agent?.mode,
                    hidden: agent?.hidden,
                    disabled:
                      agent === undefined || AgentAssetBridge.parseAgentAssetConfig(asset.config)?.disabled === true,
                  })
                }),
              invalid: (yield* registry.listInvalid()).map((entry) => Schema.decodeUnknownSync(InvalidEntry)(entry)),
            }
          }),
        ),
      )
      .handle("agent-asset.content", ({ query }) =>
        scope.atLocation(
          AgentAsset.Service.use((registry) => {
            const asset = registry.packages().find((item) => item.agent.relativePath === query.path)?.agent
            return (asset ? Effect.succeed(asset) : registry.getByPath(query.path)).pipe(
              Effect.mapError(agentAssetReadError),
              Effect.map(Schema.decodeUnknownSync(Info)),
            )
          }),
        ),
      )
      .handle("agent-asset.source", ({ query }) =>
        scope.atLocation(
          AgentAsset.Service.use((registry) =>
            registry.readSource(query.path).pipe(Effect.mapError(agentAssetReadError)),
          ),
        ),
      )
      .handle("agent-asset.apply", ({ params, payload }) =>
        scope.atSessionLocation(
          params.sessionID,
          Effect.gen(function* () {
            if (!Flag.OMNIXA_EXPERIMENTAL_CHAT_ASSET)
              return yield* new InvalidRequestError({
                message: "Agent asset creation is not enabled",
                kind: "disabled",
              })
            const service = yield* AgentAssetService.Service
            return yield* service
              .apply({
                candidate: payload.candidate,
                baseRevision: payload.baseRevision ?? null,
                overwrite: payload.overwrite,
              })
              .pipe(Effect.mapError(agentAssetWriteError), Effect.map(Schema.decodeUnknownSync(ApplyResult)))
          }),
        ),
      )
      .handle("agent-asset.delete", ({ params, payload }) =>
        scope.atSessionLocation(
          params.sessionID,
          AgentAssetService.Service.use((service) =>
            service
              .delete({ relativePath: payload.relativePath, baseRevision: payload.baseRevision ?? null })
              .pipe(Effect.mapError(agentAssetWriteError)),
          ),
        ),
      )
      .handle("agent-asset.remove", ({ payload }) =>
        scope.atLocation(
          AgentAssetService.Service.use((service) =>
            service
              .delete({ relativePath: payload.relativePath, baseRevision: payload.baseRevision ?? null })
              .pipe(Effect.mapError(agentAssetWriteError)),
          ),
        ),
      )
  }),
)

function agentAssetReadError(error: AgentAsset.ReadError) {
  if (error instanceof AgentAsset.NotFoundError)
    return new InvalidRequestError({
      message: `Agent asset not found: ${error.relativePath}`,
      field: "path",
      kind: "not_found",
    })
  return new InvalidRequestError({
    message: error instanceof Error ? error.message : String(error),
    field: "path",
    kind: error instanceof AssetPlacement.PathError ? "invalid_target" : "read_failed",
  })
}

function agentAssetWriteError(error: AgentAssetService.ApplyError | AgentAssetService.DeleteError) {
  if (error instanceof AgentAssetService.InvalidCandidateError)
    return new InvalidRequestError({ message: error.reason, kind: "invalid_candidate" })
  if (
    error instanceof AgentAssetService.StaleRevisionError ||
    error instanceof AgentAssetService.OverwriteRequiredError ||
    error instanceof AgentAssetService.ConcurrentModificationError ||
    error instanceof AgentAssetService.ReadbackMismatchError
  )
    return new ConflictError({ message: error.message, resource: error.relativePath })
  return new InvalidRequestError({
    message: error instanceof Error ? error.message : String(error),
    kind: "write_failed",
  })
}
