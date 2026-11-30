import { LocationServiceMap } from "@omnixa/core/location-services"
import { KBService } from "@omnixa/core/session/kb-service"
import { WorkspaceRouteContext } from "@omnixa/protocol/middleware/workspace-routing"
import type { KBNote } from "@omnixa/schema/kb-note"
import { Global } from "@omnixa/util/global"
import { Context, Effect } from "effect"
import { locationRefForRoute } from "../middleware/workspace-routing"

// Both public writes and notebook promotions must borrow the same Location's KB and mirror writer as tools.
export const make = Effect.fnUntraced(function* () {
  const locations = yield* LocationServiceMap.Service
  const global = yield* Global.Service
  return <A, E>(run: (kb: KBService.Interface, baseDir: (scope: KBNote.NoteScope) => string) => Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      const route = yield* WorkspaceRouteContext
      const location = locationRefForRoute(route)
      const context = yield* locations.contextEffect(location).pipe(Effect.orDie)
      return yield* run(Context.get(context, KBService.Service), (scope) =>
        scope === "global" ? global.config : location.directory,
      )
    })
})

export * as KBLocation from "./kb-location"
