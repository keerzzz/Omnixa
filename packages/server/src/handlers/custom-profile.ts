import { AgentAsset } from "@omnixa/core/agent-asset"
import { CustomProfile } from "@omnixa/core/custom-profile"
import { CustomProfileService } from "@omnixa/core/custom-profile-service"
import { ProposeCustomProfileTool } from "@omnixa/core/tool/propose-custom-profile"
import { SessionStore } from "@omnixa/core/session/store"
import { Flag } from "@omnixa/core/flag/flag"
import { LocationServiceMap } from "@omnixa/core/location-services"
import { ApiNotFoundError, ConflictError, InvalidRequestError, UnknownError } from "@omnixa/protocol/errors"
import { WorkspaceRouteContext } from "@omnixa/protocol/middleware/workspace-routing"
import { Info, InvalidEntry, Summary } from "@omnixa/schema/custom-profile"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { locationRefForRoute } from "../middleware/workspace-routing"
import { AssetLocation } from "./asset-location"

export const CustomProfileHandler = HttpApiBuilder.group(Api, "custom-profile", (handlers) =>
  Effect.gen(function* () {
    const locations = yield* LocationServiceMap.Service
    const store = yield* SessionStore.Service
    const scope = yield* AssetLocation.make("Custom profile")
    const atLocation = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const route = yield* WorkspaceRouteContext
        const context = yield* locations
          .contextEffect(locationRefForRoute(route))
          .pipe(Effect.mapError((error) => notFound(`Location not found: ${error.directory}`)))
        return yield* effect.pipe(Effect.provideContext(context))
      })

    return handlers
      .handle("custom-profile.list", ({ query }) =>
        atLocation(
          Effect.gen(function* () {
            const profiles = yield* CustomProfile.Service
            yield* profiles.reload().pipe(Effect.ignore)
            const search = query.search?.toLowerCase()
            const agents = yield* AgentAsset.Service
            const assets = [...agents.packages().map((item) => item.profile), ...(yield* profiles.list())].filter(
              (asset) =>
                !search ||
                asset.name.toLowerCase().includes(search) ||
                asset.description.toLowerCase().includes(search),
            )
            return {
              assets: assets.map(
                (asset) =>
                  new Summary({
                    kind: asset.kind,
                    name: asset.name,
                    description: asset.description,
                    relativePath: asset.relativePath,
                    revision: asset.revision,
                  }),
              ),
              invalid: (yield* profiles.listInvalid()).map((entry) => new InvalidEntry(entry)),
            }
          }),
        ),
      )
      .handle("custom-profile.content", ({ query }) =>
        atLocation(
          Effect.gen(function* () {
            const profiles = yield* CustomProfileService.Service
            const agents = yield* AgentAsset.Service
            const installed = agents.packages().find((item) => item.profile.relativePath === query.path)
            if (installed) return new Info(installed.profile)
            return yield* profiles.content(query.path).pipe(
              Effect.mapError((error) => {
                if (error._tag === "PlatformError" && error.reason._tag === "NotFound")
                  return notFound(`Profile not found: ${query.path}`)
                return new InvalidRequestError({
                  field: "path",
                  kind: "read_failed",
                  message:
                    error._tag === "PlatformError" || error._tag === "FileSystemError"
                      ? `Could not read Profile: ${query.path}`
                      : error.reason,
                })
              }),
              Effect.map((file) => new Info(file)),
            )
          }),
        ),
      )
      .handle("custom-profile.proposal", ({ params, query }) =>
        scope.atSessionLocation(
          params.sessionID,
          Effect.gen(function* () {
            if (!Flag.OMNIXA_EXPERIMENTAL_CHAT_ASSET)
              return yield* new InvalidRequestError({ message: "Custom profile creation is not enabled" })
            return yield* ProposeCustomProfileTool.resolveSaved({
              sessionID: params.sessionID,
              messageID: query.messageID,
              id: query.id,
            }).pipe(
              Effect.provideService(SessionStore.Service, store),
              Effect.mapError((error) => new InvalidRequestError({ message: error.message })),
            )
          }),
        ),
      )
      .handle("custom-profile.apply", ({ payload }) =>
        atLocation(
          Effect.gen(function* () {
            if (!Flag.OMNIXA_EXPERIMENTAL_CHAT_ASSET)
              return yield* new InvalidRequestError({ message: "Custom profile creation is not enabled" })
            const profiles = yield* CustomProfileService.Service
            return yield* profiles
              .apply({
                candidate: payload.candidate,
                baseRevision: payload.baseRevision ?? null,
                overwrite: payload.overwrite,
              })
              .pipe(
                Effect.mapError(applyError),
                Effect.map((asset) => new Info(asset)),
              )
          }),
        ),
      )
      .handle("custom-profile.delete", ({ payload }) =>
        atLocation(
          Effect.gen(function* () {
            const profiles = yield* CustomProfileService.Service
            return yield* profiles
              .delete({
                relativePath: payload.relativePath,
                baseRevision: payload.baseRevision ?? null,
              })
              .pipe(
                Effect.mapError((error) =>
                  error instanceof CustomProfileService.NotFoundError
                    ? notFound(`Profile not found: ${error.relativePath}`)
                    : applyError(error),
                ),
              )
          }),
        ),
      )
      .handle("custom-profile.remove", ({ payload }) =>
        atLocation(
          Effect.gen(function* () {
            const profiles = yield* CustomProfileService.Service
            return yield* profiles
              .delete({
                relativePath: payload.relativePath,
                baseRevision: payload.baseRevision ?? null,
              })
              .pipe(
                Effect.mapError((error) =>
                  error instanceof CustomProfileService.NotFoundError
                    ? notFound(`Profile not found: ${error.relativePath}`)
                    : applyError(error),
                ),
              )
          }),
        ),
      )
  }),
)

function notFound(message: string) {
  return new ApiNotFoundError({ name: "NotFoundError", data: { message } })
}

function applyError(error: CustomProfileService.ApplyError) {
  if (error instanceof CustomProfileService.InvalidCandidateError)
    return new InvalidRequestError({ message: error.reason })
  if (
    error instanceof CustomProfileService.StaleRevisionError ||
    error instanceof CustomProfileService.OverwriteRequiredError ||
    error instanceof CustomProfileService.ConcurrentModificationError ||
    error instanceof CustomProfileService.ReadbackMismatchError
  )
    return new ConflictError({ message: error.message, resource: error.relativePath })
  if (
    error instanceof CustomProfileService.WriteFailedError ||
    error instanceof CustomProfileService.RollbackFailedError
  )
    return new UnknownError({ message: error.message })
  return new UnknownError({ message: "Custom profile storage operation failed" })
}
