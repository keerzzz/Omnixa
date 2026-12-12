import type { PermissionApi } from "@omnixa/client/effect/api"
import type { Agent } from "@omnixa/schema/agent"
import type { Permission } from "@omnixa/schema/permission"
import type { Session } from "@omnixa/schema/session"
import type { Effect } from "effect"
import type { Hooks } from "./registration.js"

export interface PermissionEvaluation {
  readonly sessionID: Session.ID
  readonly agent?: Agent.ID
  readonly action: string
  readonly resources: ReadonlyArray<string>
  readonly metadata?: Record<string, unknown>
  readonly source?: Permission.Source
  effect: Permission.Effect
  message?: string
}

export interface PermissionAssertInput {
  readonly sessionID: Session.ID
  readonly agent?: Agent.ID
  readonly action: string
  readonly resources: ReadonlyArray<string>
  readonly save?: ReadonlyArray<string>
  readonly metadata?: Record<string, unknown>
  readonly source?: Permission.Source
  readonly requireExplicitAsk?: boolean
}

export interface PermissionHooks {
  readonly evaluate: PermissionEvaluation
}

export type PermissionDomain = Pick<PermissionApi<unknown>, "list" | "get" | "reply"> & {
  readonly hook: Hooks<PermissionHooks>
  /** Assert a permission action scoped to this plugin's registered namespace via Core Permission.Service. */
  readonly assert: (input: PermissionAssertInput) => Effect.Effect<void, Error>
}
