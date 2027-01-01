import { describe, expect, test } from "bun:test"
import type { PersistenceSyncAPI, PersistenceSyncCallback, SyncStorage } from "@solid-primitives/storage"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { flushPersisted, persistStore } from "./persist"

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type State = { count: number; label: string }

function setup(input: { initial?: string | null; delay?: number; sync?: PersistenceSyncAPI }) {
  const writes: string[] = []

  return createRoot((dispose) => {
    const [store, setStore] = createStore<State>({ count: 0, label: "" })

    const persist = persistStore({
      store,
      setStore,
      name: "state",
      storage: {
        getItem: () => input.initial ?? null,
        setItem: (_key: string, value: string) => {
          writes.push(value)
        },
        removeItem: () => {},
      } satisfies SyncStorage,
      serialize: JSON.stringify,
      deserialize: JSON.parse,
      sync: input.sync,
      delay: input.delay ?? 10,
    })

    return { store, set: persist.setStore, persist, writes, dispose }
  })
}

describe("persistStore", () => {
  test("async initialization reports hydration failures to its caller", async () => {
    const [store, setStore] = createStore({ count: 0 })
    const failure = new Error("invalid document")

    const persist = persistStore({
      store,
      setStore,
      name: "hydrate",
      storage: {
        getItem: async () => "invalid",
        setItem: async () => {},
        removeItem: async () => {},
      },
      serialize: JSON.stringify,
      deserialize: () => {
        throw failure
      },
    })

    await expect(persist.init).rejects.toBe(failure)
    expect(store.count).toBe(0)
  })

  test("a failed serialization keeps the edit pending until a successful flush", async () => {
    const writes: string[] = []

    const value = createRoot((dispose) => {
      const [store, setStore] = createStore({ intent: "" })
      let available = false

      const persist = persistStore({
        store,
        setStore,
        name: "encode",
        storage: {
          getItem: () => null,
          setItem: (_key, next) => {
            writes.push(next)
          },
          removeItem: () => {},
        } satisfies SyncStorage,
        serialize: (current) => {
          if (!available) throw new Error("encoding failed")

          return JSON.stringify(current)
        },
        deserialize: JSON.parse,
      })

      return { persist, dispose, recover: () => (available = true) }
    })

    value.persist.setStore("intent", "latest")
    await expect(value.persist.flush()).rejects.toThrow("encoding failed")
    expect(writes).toEqual([])
    value.recover()
    await flushPersisted()
    value.dispose()
    expect(writes).toEqual([JSON.stringify({ intent: "latest" })])
  })

  test("marks the store dirty on set and writes once after the delay", async () => {
    const value = setup({})
    value.set("count", 1)
    value.set("count", 2)
    value.set("label", "a")
    expect(value.store.count).toBe(2)
    expect(value.writes).toEqual([])
    await wait(30)
    expect(value.writes).toEqual([JSON.stringify({ count: 2, label: "a" })])
    value.dispose()
  })

  test("skips the write when the serialized value did not change", async () => {
    const value = setup({ delay: 10_000 })
    value.set("count", 1)
    await value.persist.flush()
    value.set("count", 1)
    await value.persist.flush()
    expect(value.writes).toHaveLength(1)
    value.dispose()
  })

  test("hydrates synchronously from sync storage without writing back", async () => {
    const value = setup({ initial: JSON.stringify({ count: 5, label: "saved" }), delay: 10_000 })
    expect(value.store).toEqual({ count: 5, label: "saved" })
    await value.persist.flush()
    expect(value.writes).toEqual([])
    value.dispose()
  })

  test("applies another window's value when clean and ignores it while dirty", async () => {
    const listeners: PersistenceSyncCallback[] = []
    const sent: string[] = []

    const value = setup({
      delay: 10_000,
      sync: [(subscriber) => listeners.push(subscriber), (_key, next) => sent.push(String(next))],
    })

    listeners[0]({ key: "state", newValue: JSON.stringify({ count: 3, label: "remote" }), timeStamp: 0 })
    expect(value.store).toEqual({ count: 3, label: "remote" })
    value.set("label", "local")
    listeners[0]({ key: "state", newValue: JSON.stringify({ count: 4, label: "remote-2" }), timeStamp: 0 })
    expect(value.store).toEqual({ count: 3, label: "local" })
    await value.persist.flush()
    expect(sent).toEqual([JSON.stringify({ count: 3, label: "local" })])
    value.dispose()
  })

  test("a remote value arriving during a no-op local set is adopted when the save finds no change", async () => {
    const listeners: PersistenceSyncCallback[] = []
    const sent: string[] = []

    const value = setup({
      delay: 10_000,
      sync: [(subscriber) => listeners.push(subscriber), (_key, next) => sent.push(String(next))],
    })

    value.set("count", 1)
    await value.persist.flush()
    // Setting the same value again marks the store dirty without changing it.
    value.set("count", 1)
    listeners[0]({ key: "state", newValue: JSON.stringify({ count: 1, label: "remote" }), timeStamp: 0 })
    expect(value.store.label).toBe("")
    await value.persist.flush()
    expect(value.store).toEqual({ count: 1, label: "remote" })
    expect(value.writes).toHaveLength(1)
    expect(sent).toHaveLength(1)
    // A later save must not consider the adopted value a local change.
    value.set("count", 1)
    await value.persist.flush()
    expect(value.writes).toHaveLength(1)
    value.dispose()
  })

  test("a remote revert to the saved value during a no-op local set clears an earlier held change", async () => {
    const listeners: PersistenceSyncCallback[] = []
    const value = setup({ delay: 10_000, sync: [(subscriber) => listeners.push(subscriber), () => {}] })
    value.set("label", "saved")
    await value.persist.flush()
    value.set("label", "saved")
    listeners[0]({ key: "state", newValue: JSON.stringify({ count: 0, label: "changed" }), timeStamp: 0 })
    listeners[0]({ key: "state", newValue: JSON.stringify({ count: 0, label: "saved" }), timeStamp: 0 })
    await value.persist.flush()
    expect(value.store).toEqual({ count: 0, label: "saved" })
    expect(value.writes).toHaveLength(1)
    value.dispose()
  })

  test("a remote value arriving during a real local change is dropped in favour of the local one", async () => {
    const listeners: PersistenceSyncCallback[] = []
    const value = setup({ delay: 10_000, sync: [(subscriber) => listeners.push(subscriber), () => {}] })
    value.set("count", 1)
    listeners[0]({ key: "state", newValue: JSON.stringify({ count: 9, label: "remote" }), timeStamp: 0 })
    await value.persist.flush()
    expect(value.store).toEqual({ count: 1, label: "" })
    expect(value.writes).toEqual([JSON.stringify({ count: 1, label: "" })])
    value.dispose()
  })

  test("flushPersisted waits for a disposed owner's last edit behind an in-flight write", async () => {
    const release = Promise.withResolvers<void>()
    const events: string[] = []

    const owner = createRoot((dispose) => {
      const [store, setStore] = createStore({ text: "" })

      const persist = persistStore({
        store,
        setStore,
        name: "closing",
        storage: {
          getItem: async () => null,
          setItem: async (_key, value) => {
            await release.promise
            events.push(value)
          },
          removeItem: async () => {},
        },
        serialize: JSON.stringify,
        deserialize: JSON.parse,
      })

      return { dispose, persist }
    })

    await owner.persist.init
    owner.persist.setStore("text", "first")
    const first = owner.persist.flush()
    owner.persist.setStore("text", "final")
    owner.dispose()

    const closing = flushPersisted().then(() => {
      events.push("closed")
    })

    release.resolve()
    await Promise.all([first, closing])
    expect(events).toEqual(['{"text":"first"}', '{"text":"final"}', "closed"])
  })

  test("flushes and cleanup share a queued encoding failure", async () => {
    const release = Promise.withResolvers<void>()
    const failure = new Error("final edit could not be encoded")
    const encoded: string[] = []
    const writes: string[] = []

    const owner = createRoot((dispose) => {
      const [store, setStore] = createStore({ text: "" })

      const persist = persistStore({
        store,
        setStore,
        name: "closing-encode",
        storage: {
          getItem: async () => null,
          setItem: (_key, raw) => {
            writes.push(raw)

            return release.promise
          },
          removeItem: async () => {},
        },
        serialize: (state) => {
          encoded.push(state.text)

          if (encoded.length === 2) throw failure

          return JSON.stringify(state)
        },
        deserialize: JSON.parse,
      })

      return { dispose, persist }
    })

    await owner.persist.init
    owner.persist.setStore("text", "first")
    const first = owner.persist.flush()
    owner.persist.setStore("text", "final")
    const joined = owner.persist.flush()
    owner.dispose()
    const closing = Promise.allSettled([joined, flushPersisted(), flushPersisted()])
    release.resolve()
    await first
    const results = await closing
    await flushPersisted()
    expect(encoded).toEqual(["first", "final"])
    expect(writes).toEqual(['{"text":"first"}'])
    expect(results).toEqual([
      { status: "rejected", reason: failure },
      { status: "rejected", reason: failure },
      { status: "rejected", reason: failure },
    ])
  })

  test("disposing the owner and flushPersisted both save pending changes", async () => {
    const first = setup({ delay: 10_000 })
    first.set("count", 1)
    first.dispose()
    expect(first.writes).toHaveLength(1)

    const second = setup({ delay: 10_000 })
    second.set("count", 2)
    await flushPersisted()
    expect(second.writes).toEqual([JSON.stringify({ count: 2, label: "" })])
    second.dispose()
    expect(second.writes).toHaveLength(1)
  })
})

for (const outcome of ["saved", "failed"] as const) {
  test("flush waits for the async storage acknowledgement before a dependent request: " + outcome, async () => {
    const started = Promise.withResolvers<void>()
    const acknowledged = Promise.withResolvers<void>()
    const failure = new Error("Storage unavailable")
    const writes: string[] = []

    const value = createRoot((dispose) => {
      const [store, setStore] = createStore({ intent: "" })

      const persist = persistStore({
        store,
        setStore,
        name: "request-intent",
        storage: {
          getItem: () => Promise.resolve(null),
          setItem: (_key, raw) => {
            writes.push(raw)
            started.resolve()

            return writes.length === 1 ? acknowledged.promise : Promise.resolve()
          },
          removeItem: () => Promise.resolve(),
        },
        serialize: JSON.stringify,
        deserialize: JSON.parse,
      })

      return { persist, dispose }
    })

    const requests: string[] = []
    value.persist.setStore("intent", "save-profile")
    const request = value.persist.flush().then(() => requests.push("save-profile"))
    void request.catch(() => undefined)
    await started.promise

    try {
      expect(requests).toEqual([])
    } finally {
      if (outcome === "saved") acknowledged.resolve()

      if (outcome === "failed") acknowledged.reject(failure)
    }

    if (outcome === "saved") {
      await request
      expect(requests).toEqual(["save-profile"])
    }

    if (outcome === "failed") {
      await expect(request).rejects.toBe(failure)
      expect(requests).toEqual([])
      await value.persist.flush()
      expect(writes).toEqual(['{"intent":"save-profile"}', '{"intent":"save-profile"}'])
    }

    value.dispose()
  })
}

test("an asynchronous write finishes before a newer intent and a failed value remains retryable", async () => {
  const writes: string[] = []
  const acknowledgements = Array.from({ length: 3 }, () => Promise.withResolvers<void>())
  acknowledgements.forEach((value) => void value.promise.catch(() => undefined))
  const secondStarted = Promise.withResolvers<void>()

  const value = createRoot((dispose) => {
    const [store, setStore] = createStore({ intent: "" })

    const persist = persistStore({
      store,
      setStore,
      name: "ordered-intent",
      storage: {
        getItem: () => Promise.resolve(null),
        setItem: (_key, serialized) => {
          writes.push(serialized)

          if (writes.length === 2) secondStarted.resolve()

          return acknowledgements[writes.length - 1].promise
        },
        removeItem: () => Promise.resolve(),
      },
      serialize: JSON.stringify,
      deserialize: JSON.parse,
    })

    return { persist, dispose }
  })

  value.persist.setStore("intent", "first")
  const first = value.persist.flush()
  value.persist.setStore("intent", "latest")
  const second = value.persist.flush()
  void second.catch(() => undefined)
  expect(writes).toEqual([JSON.stringify({ intent: "first" })])
  acknowledgements[0].resolve()
  await first
  await secondStarted.promise
  expect(writes).toEqual([JSON.stringify({ intent: "first" }), JSON.stringify({ intent: "latest" })])
  acknowledgements[1].reject(new Error("disk full"))
  await expect(second).rejects.toThrow("disk full")
  const retry = value.persist.flush()
  expect(writes).toEqual([
    JSON.stringify({ intent: "first" }),
    JSON.stringify({ intent: "latest" }),
    JSON.stringify({ intent: "latest" }),
  ])
  acknowledgements[2].resolve()
  await retry
  await value.persist.flush()
  expect(writes).toHaveLength(3)
  value.dispose()
})
