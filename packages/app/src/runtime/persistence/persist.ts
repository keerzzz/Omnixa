import type { AsyncStorage, PersistenceSyncAPI, SyncStorage } from "@solid-primitives/storage"
import { getOwner, onCleanup, untrack } from "solid-js"
import { reconcile, type SetStoreFunction, type Store } from "solid-js/store"

export const persistSaveDelay = 100

const pending = new Set<() => Promise<void>>()

type Closing = { saved: Promise<void>; discarded?: boolean }

const closing = new WeakMap<AsyncStorage, Map<string, Closing>>()

// Removal already supersedes issued documents in DraftStore. Also drop edits still queued at close.
export function discardClosingDraft(storage: AsyncStorage, key: string) {
  const entry = closing.get(storage)?.get(key)

  if (entry) entry.discarded = true
}

type Write = { promise: Promise<void>; value?: string; queued?: Promise<void> }

/** Serialize and write every store with unsaved changes now. */
export function flushPersisted() {
  return Promise.all([...pending].map((save) => save())).then(() => undefined)
}

const flushInBackground = () =>
  void flushPersisted().catch((error) => console.error("[persistence] flush failed", error))

// Covers synchronous web storage. Desktop registers its own pagehide handling earlier than this
// module loads, so its shutdown path calls flushPersisted() itself before flushing namespaces.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushInBackground()
  })
  window.addEventListener("pagehide", flushInBackground)
}

// A store whose serialized form is written to storage on a schedule instead of on every setter
// call. The setter only marks the store dirty; serialization happens once per save window, once
// per owner cleanup, and when the page hides. Mirrors VS Code's Memento.
export function persistStore<T extends object>(input: {
  store: Store<T>
  setStore: SetStoreFunction<T>
  name: string
  storage: SyncStorage | AsyncStorage
  serialize: (value: T) => string
  deserialize: (raw: string) => T
  sync?: PersistenceSyncAPI
  delay?: number
  /** Physical document shared by otherwise independent storage adapters across remounts. */
  target?: { storage: AsyncStorage; key: string }
  /** Replaces `storage.setItem` for stores whose storage can take the value itself. */
  write?: (value: T, serialized: string) => void | Promise<void>
}) {
  const delay = input.delay ?? persistSaveDelay
  let dirty = false
  let touched = false
  let last: string | undefined
  // The newest value another window wrote while this store was dirty; applied at save time if the
  // local setter calls turned out not to change anything.
  let remote: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let writing: Write | undefined
  let disposed = false
  let closingDraft: Closing | undefined
  let finalWrite: Promise<void> | undefined

  // A flush waiting for initialization can resume after a replacement has saved the same key.
  const save = (): Promise<void> => {
    if (!disposed) return saveLatest()

    finalWrite ??= saveLatest().finally(() => {
      // A captured setter can still queue another edit after cleanup.
      if (!writing && timer === undefined) pending.delete(save)
    })

    return finalWrite
  }

  const saveLatest = async (failed?: Write): Promise<void> => {
    clearTimeout(timer)
    timer = undefined

    if (writing) {
      const current = writing

      // All waiters share the next attempt, even if encoding fails before a write starts.
      const follow = (failure?: Write) => {
        current.queued ??= saveLatest(failure)

        return current.queued
      }

      return current.promise.then(() => follow(), dirty ? () => follow(current) : undefined)
    }

    if (!dirty || closingDraft?.discarded) {
      pending.delete(save)

      return
    }

    // Only consume the edit and any deferred external value once serialization succeeds.
    const next = untrack(() => input.serialize(input.store))

    // A setter can leave the failed document unchanged. Only a later flush may retry it.
    if (failed && next === failed.value) return failed.promise
    dirty = false
    const held = remote
    remote = undefined

    if (next === last) {
      if (held !== undefined && held !== last) hydrate(held)
      pending.delete(save)

      return
    }

    const accepted = () => {
      last = next
      input.sync?.[1](input.name, next)

      if (!dirty) pending.delete(save)
    }

    try {
      const result = input.write ? input.write(input.store, next) : input.storage.setItem(input.name, next)

      if (!(result instanceof Promise)) return accepted()
      writing = { value: next, promise: result.then(accepted) }
      await writing.promise
    } catch (error) {
      dirty = true

      if (!disposed) pending.add(save)

      throw error
    } finally {
      writing = undefined
    }
  }

  const saveInBackground = () => save().catch((error) => console.error("[persistence] write failed", error))

  const setStore: SetStoreFunction<T> = (...values: unknown[]) => {
    // SAFETY: callers see Solid's overloaded setter. Forward the exact path and updater they supplied.
    const apply = input.setStore as (...path: unknown[]) => void
    apply(...values)
    finalWrite = undefined
    dirty = true
    touched = true
    pending.add(save)
    timer ??= setTimeout(() => void saveInBackground(), delay)
  }

  const hydrate = (raw: string) => {
    last = raw
    input.setStore(reconcile(input.deserialize(raw)))
  }

  // A draft migration can finish its final read after the owner has gone away.
  const initialize = (raw: string | null) => {
    if (raw && !disposed && !touched) hydrate(raw)

    return raw
  }

  // Neither a new load (which may migrate an old key) nor an early edit can pass a closing save.
  const target = input.target
  const previous = target && closing.get(target.storage)?.get(target.key)?.saved

  if (previous)
    writing = {
      promise: previous.then(() => {
        writing = undefined
      }),
    }

  const read = writing
    ? writing.promise.then(() => (disposed ? null : input.storage.getItem(input.name)))
    : input.storage.getItem(input.name)

  const init = read instanceof Promise ? read.then(initialize) : initialize(read)

  input.sync?.[0]((data) => {
    if (data.key !== input.name || (data.url ?? location.href) !== location.href) return

    if (!data.newValue) return

    // A real unsaved local change wins over another window's write, as in VS Code's storage
    // service; whether the change is real is only known when the store is serialized. Every
    // remote value replaces the held one, including a revert to `last`, so the save sees the
    // other window's final state rather than an intermediate one.
    if (dirty || writing) {
      remote = data.newValue

      return
    }

    if (data.newValue === last) return
    hydrate(data.newValue)
  })

  if (getOwner())
    onCleanup(() => {
      disposed = true

      if (!dirty && !writing) return
      const saved = saveInBackground()

      if (!target) return
      const saves = closing.get(target.storage) ?? new Map<string, Closing>()
      const entry = saves.get(target.key)
      // Consecutive closes waiting on each other belong to the same discard operation.
      closingDraft = entry && !entry.discarded ? entry : { saved }
      closingDraft.saved = saved
      closing.set(target.storage, saves)
      saves.set(target.key, closingDraft)

      // The writer reports failures. A replacement reads whatever the storage actually accepted.
      void saved.then(() => {
        if (saves.get(target.key)?.saved === saved) saves.delete(target.key)
      })
    })

  return { setStore, init, flush: save }
}
