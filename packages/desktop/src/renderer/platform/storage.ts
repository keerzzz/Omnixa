import {
  createDraftStore,
  createNamespaceStorage,
  flushPersisted,
  type NamespaceStorage,
  type Platform,
} from "@omnixa/app/desktop"
import type { ElectronAPI } from "../api-types"
import { onBeforeDispose } from "../ipc-client"

export function createDesktopStorage(api: ElectronAPI) {
  const namespaces = new Map<string, NamespaceStorage>()
  const driver = { items: api.storeItems, update: api.storeUpdate, clear: api.storeClear }

  const storage: NonNullable<Platform["storage"]> = (name = "default.dat") => {
    const cached = namespaces.get(name)

    if (cached) return cached
    const next = createNamespaceStorage(driver, name)
    namespaces.set(name, next)

    return next
  }

  // Dirty stores must serialize into their namespaces before the namespaces are sent; the app's
  // own pagehide listener registers after the IPC client's, so it cannot be relied on here.
  const flush = () => {
    const stored = flushPersisted()
    // Post the current namespace batches before yielding: pagehide cannot wait for a previous reply. Once all
    // store writers have settled, flush again to include an edit queued behind an in-flight asynchronous writer.
    const requested = Promise.all([...namespaces.values()].map((namespace) => namespace.flush()))

    return Promise.all([stored, requested]).then(() =>
      Promise.all([...namespaces.values()].map((namespace) => namespace.flush())),
    )
  }

  api.onStoreChanged((name, insert, remove, revision) => namespaces.get(name)?.accept(insert, remove, revision))
  // Durability boundaries: the window going away, and it leaving the foreground.
  onBeforeDispose(flush)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden")
      void flush().catch((error) => console.error("[persistence] background flush failed", error))
  })

  return {
    storage,
    draftStore: createDraftStore({
      get: api.draftGet,
      set: api.draftSet,
      remove: api.draftDelete,
      putBlob: (blob) => blob.arrayBuffer().then(api.draftBlobPut),
      getBlob: (id) => api.draftBlobGet(id).then((data) => data && new Blob([data])),
    }),
  }
}
