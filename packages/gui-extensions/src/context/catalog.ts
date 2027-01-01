import { createMemo, type Accessor } from "solid-js"
import type { SessionAttemptInfo } from "@omnixa/client/promise"
import { createKeyed, type MountedSession } from "../sdk"

const location = (session: MountedSession) => (session.directory ? { directory: session.directory } : undefined)

/** Loads the routed location's catalogs, using the actual attempt's connection while available. */
export function syncCatalog(
  session: Accessor<MountedSession>,
  enabled?: Accessor<boolean>,
  attempt?: Accessor<SessionAttemptInfo | undefined>,
) {
  // Reuse reads while another session has the same location and execution source.
  const target = createMemo(
    () => {
      if (enabled && !enabled()) return undefined
      const current = session()
      const source = attempt?.()

      return current.server.connected
        ? {
            data: current.server.data,
            ref: location(current),
            providerID: source?.model.providerID,
            connection: source?.connection,
          }
        : undefined
    },
    undefined,
    {
      equals: (a, b) =>
        a?.data === b?.data &&
        a?.ref?.directory === b?.ref?.directory &&
        a?.providerID === b?.providerID &&
        JSON.stringify(a?.connection) === JSON.stringify(b?.connection),
    },
  )

  // Loads again when the server reconnects or is replaced, and when another session's directory is routed.
  createKeyed(
    target,
    (current) =>
      void (async () => {
        if (!current.ref) await current.data.location.syncInfo()
        const resolved = current.ref ?? current.data.location.default()
        await Promise.all([
          current.data.location.provider.sync(resolved),
          current.connection && current.providerID
            ? current.data.location.model.catalog.sync(current.providerID, current.connection, resolved)
            : current.data.location.model.sync(resolved),
        ])
      })().catch(() => undefined),
  )
}

/** Reads one execution source's model and leaves changed source revisions unknown. */
export function catalogModel(
  session: MountedSession,
  model: { readonly providerID: string; readonly id: string },
  attempt?: Pick<SessionAttemptInfo, "connection" | "sourceRevision">,
) {
  const ref = location(session)
  const providers = session.server.data.location.provider.list(ref)

  const models = attempt?.connection
    ? session.server.data.location.model.catalog.get(model.providerID, attempt.connection, ref)
    : session.server.data.location.model.list(ref)

  if (!providers || !models) return
  const provider = providers.findLast((item) => item.id === model.providerID)

  if (!provider) return

  return {
    provider,
    model: models.findLast(
      (item) =>
        item.providerID === model.providerID &&
        item.id === model.id &&
        item.status !== "deprecated" &&
        (attempt?.sourceRevision === undefined || item.sourceRevision === attempt.sourceRevision),
    ),
  }
}
