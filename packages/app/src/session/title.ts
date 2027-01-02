import type { SessionInfo } from "@omnixa/client/promise"
import { displayLabel } from "@omnixa/util/session-title-fallback"
import type { ServerCtx } from "@/runtime/server/runtime"

const pattern = /^(New session|Child session) - \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export function sessionLabel(session: Pick<SessionInfo, "title" | "parentID">) {
  return displayLabel(session)
}

export function sessionTitle(title?: string) {
  if (!title) return title
  const match = title.match(pattern)

  return match?.[1] ?? title
}

export function renameSession(ctx: Pick<ServerCtx, "data">, session: SessionInfo, title: string) {
  return ctx.data.session.rename(session, title)
}
