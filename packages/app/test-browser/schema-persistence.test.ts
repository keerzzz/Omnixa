import { describe, expect, test } from "bun:test"
import { Schema, SchemaGetter } from "effect"
import { createComputed, createRoot } from "solid-js"
import type { Platform } from "@/runtime/platform/platform"
import { createDraftStore, draftTextThreshold, referencedDraftBlobs } from "@/runtime/persistence/drafts"
import { flushPersisted } from "@/runtime/persistence/persist"
import { Persist, persisted, removePersisted } from "@/runtime/persistence/storage"
import { Persistence } from "@/runtime/persistence/schema"
import { TabStorage } from "@/shell/tabs/schema"

const Current = Schema.Struct({
  enabled: Schema.Boolean,
  label: Schema.String,
})

const initial = { enabled: true, label: "default" }

const Stored = Persistence.migrate(
  Current,
  Persistence.legacy({ oldLabel: Schema.optional(Schema.String), label: Schema.optional(Schema.String) }).pipe(
    Schema.decode({
      decode: SchemaGetter.transform((value) =>
        value.oldLabel === undefined ? value : { ...value, label: value.oldLabel },
      ),
      encode: SchemaGetter.passthrough(),
    }),
  ),
)

const web: Platform = {
  platform: "web",
  openExternal: () => undefined,
  restart: async () => undefined,
  notify: async () => undefined,
}

function desktop() {
  const values = new Map<string, string>()

  const platform: Platform = {
    ...web,
    platform: "desktop",
    windowID: "schema-test",
    openDirectoryPickerDialog: async () => null,
    storage: (name) => ({
      getItem: async (key) => values.get(`${name}:${key}`) ?? null,
      setItem: async (key, value) => void values.set(`${name}:${key}`, value),
      removeItem: async (key) => void values.delete(`${name}:${key}`),
    }),
  }

  return { values, platform }
}

function draft(session: string, hold: "read" | "reload" | "upload", failure?: Error, failAt = 1) {
  const target = Persist.prompt(Persist.session("cmVwbw", session, "prompt"))
  const key = `${target.storage}:${target.key}`
  const documents = new Map<string, string>()
  const blobs = new Map<string, Blob>()
  const writes: string[] = []
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()

  const pause = () => {
    started.resolve()

    return release.promise
  }

  const driver = {
    get: async (name) => {
      const snapshot = documents.get(name) ?? null

      if (hold === "read" || (hold === "reload" && snapshot !== null)) await pause()

      return snapshot
    },
    set: async (name, raw, strict) => {
      writes.push(raw)

      if (failure && writes.length === failAt) throw failure
      const missing = [...referencedDraftBlobs(raw)].filter((id) => !blobs.has(id))

      if (!strict || !missing.length) documents.set(name, raw)

      return missing
    },
    remove: async (name) => void documents.delete(name),
    putBlob: async (blob) => {
      if (hold === "upload") await pause()
      const id = Bun.hash(await blob.text()).toString(16)
      blobs.set(id, blob)

      return id
    },
    getBlob: async (id) => blobs.get(id) ?? null,
  } satisfies Parameters<typeof createDraftStore>[0]

  const platform = { ...web, draftStore: createDraftStore(driver) }

  const mount = (document = target) =>
    createRoot((dispose) => {
      const [state, set, init, , flush] = persisted(document, Stored, initial, platform)

      return { dispose, state, set, init, flush }
    })

  return { key, driver, platform, mount, writes, started: started.promise, release: release.resolve }
}

describe("schema-backed persistence", () => {
  test("clears the recent tab after restoring it from storage", () => {
    const target = Persist.global("schema-recent-clear")
    const key = `${target.storage}:${target.key}`
    localStorage.setItem(key, JSON.stringify({ key: "session-tab" }))
    createRoot((dispose) => {
      const [state, setState] = persisted(target, TabStorage.Recent, { key: undefined }, web)

      try {
        expect(state.key).toBe("session-tab")
        setState("key", undefined)
        expect(state.key).toBeUndefined()
        flushPersisted()
        expect(localStorage.getItem(key)).toBe("{}")
      } finally {
        dispose()
      }
    })
  })

  test("migrates sync storage and writes only the current representation", () => {
    const target = Persist.global("schema-sync")
    const key = `${target.storage}:${target.key}`
    localStorage.setItem(key, JSON.stringify({ oldLabel: "saved" }))
    createRoot((dispose) => {
      const [state, setState, , ready] = persisted(target, Stored, initial, web)
      expect(ready.promise).toBeUndefined()
      expect(state).toEqual({ enabled: true, label: "saved" })
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ enabled: true, label: "saved" })
      setState("enabled", false)
      flushPersisted()
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ enabled: false, label: "saved" })
      dispose()
    })
  })

  test("keeps valid current fields that the migration reader does not name", () => {
    const target = Persist.global("schema-unnamed-field")
    const key = `${target.storage}:${target.key}`
    localStorage.setItem(key, JSON.stringify({ enabled: false, label: "kept" }))
    createRoot((dispose) => {
      const [state] = persisted(target, Stored, initial, web)
      expect(state).toEqual({ enabled: false, label: "kept" })
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ enabled: false, label: "kept" })
      dispose()
    })
  })

  test("recovers invalid fields and strips fields outside the schema", () => {
    const target = Persist.global("schema-invalid-field")
    localStorage.setItem(
      `${target.storage}:${target.key}`,
      JSON.stringify({ enabled: "false", label: "kept", extra: 1 }),
    )
    createRoot((dispose) => {
      const [state] = persisted(target, Stored, initial, web)
      expect(state).toEqual({ enabled: true, label: "kept" })
      dispose()
    })
  })

  test("malformed JSON falls back to a typed initial state", () => {
    const target = Persist.global("schema-invalid-json")
    localStorage.setItem(`${target.storage}:${target.key}`, '{"label":"\\x"}')
    createRoot((dispose) => {
      const [state] = persisted(target, Stored, { enabled: false, label: "initial" }, web)
      expect(state).toEqual({ enabled: false, label: "initial" })
      expect(localStorage.getItem(`${target.storage}:${target.key}`)).toBeNull()
      dispose()
    })
  })

  test("relocates and canonicalizes desktop state before becoming ready", async () => {
    const storage = desktop()
    storage.values.set("undefined:old-schema", JSON.stringify({ oldLabel: "desktop" }))

    const root = createRoot((dispose) => ({
      dispose,
      state: persisted(
        { ...Persist.global("schema-desktop"), previousKey: "old-schema" },
        Stored,
        initial,
        storage.platform,
      ),
    }))

    try {
      expect(root.state[3]()).toBe(false)
      await root.state[3].promise
      expect(root.state[0]).toEqual({ enabled: true, label: "desktop" })
      expect(storage.values.has("undefined:old-schema")).toBe(false)
      expect(JSON.parse(storage.values.get("omnixa.global.dat:schema-desktop")!)).toEqual({
        enabled: true,
        label: "desktop",
      })
      root.state[1]("label", "changed")
      flushPersisted()
      expect(JSON.parse(storage.values.get("omnixa.global.dat:schema-desktop")!)).toEqual({
        enabled: true,
        label: "changed",
      })
    } finally {
      root.dispose()
    }
  })

  test("a late desktop read does not overwrite an edit made while loading", async () => {
    const pending = Promise.withResolvers<string | null>()
    const storage = desktop()
    storage.platform.storage = () => ({
      getItem: () => pending.promise,
      setItem: async () => undefined,
      removeItem: async () => undefined,
    })

    const root = createRoot((dispose) => ({
      dispose,
      state: persisted(Persist.global("schema-late"), Stored, initial, storage.platform),
    }))

    try {
      root.state[1]("label", "new edit")
      pending.resolve(JSON.stringify({ oldLabel: "old state" }))
      await root.state[3].promise
      expect(root.state[0].label).toBe("new edit")
    } finally {
      root.dispose()
    }
  })

  test.each(["miss", "migration"])("a late draft %s cannot replay a failed edit before retry", async (phase) => {
    const failure = new Error("write refused")
    const value = draft(phase, phase === "miss" ? "read" : "upload", failure)
    const source = JSON.stringify({ oldLabel: "x".repeat(draftTextThreshold) })
    const expected = JSON.stringify({ enabled: true, label: "latest" })
    localStorage.setItem(value.key, source)
    const owner = value.mount()

    try {
      await value.started
      owner.set({ label: "latest" })
      const first = flushPersisted()
      value.release()
      await expect(first).rejects.toBe(failure)
      await owner.init
      expect(owner.state.label).toBe("latest")
      expect(value.writes).toEqual([expected])
      expect(await value.driver.get(value.key)).toBeNull()
      expect(localStorage.getItem(value.key)).toBe(source)
      await owner.flush()
      await owner.flush()
      expect(value.writes).toEqual([expected, expected])
      expect(await value.driver.get(value.key)).toBe(expected)
    } finally {
      value.release()
      owner.dispose()
      localStorage.removeItem(value.key)
    }
  })

  test.each(["legacy", "queued", "early"] as const)("a remounted draft keeps the latest edit (%s)", async (phase) => {
    const value = draft(phase, "upload")
    const large = "n".repeat(draftTextThreshold)

    if (phase === "legacy") localStorage.setItem(value.key, JSON.stringify({ oldLabel: "previous" }))

    const owner = value.mount()

    if (phase !== "legacy") await owner.init
    owner.set({ label: large })
    const writing = flushPersisted()
    await value.started

    if (phase !== "legacy") owner.set({ label: "last before close" })
    owner.dispose()

    // The next owner opens before encoding has issued a single document write.
    const next = value.mount()

    try {
      if (phase === "early") next.set({ label: "after reopen" })
      const closing = flushPersisted()
      value.release()
      await Promise.all([owner.init, writing, closing, next.init])
      const latest = { early: "after reopen", queued: "last before close", legacy: large }[phase]
      const stored = await createDraftStore(value.driver).getItem(value.key)
      expect(stored).toBe(JSON.stringify({ enabled: true, label: latest }))
      expect(next.state.label).toBe(latest)
    } finally {
      value.release()
      next.dispose()
      localStorage.removeItem(value.key)
    }
  })

  test("a failed in-flight draft write does not discard a distinct edit queued at close", async () => {
    const failure = new Error("first write refused")
    const value = draft("close-failure", "upload", failure)
    const owner = value.mount()
    await owner.init
    owner.set({ label: "x".repeat(draftTextThreshold) })
    const first = flushPersisted()
    await value.started
    owner.set({ label: "unsent edit" })
    owner.dispose()

    const closing = flushPersisted()
    const results = Promise.allSettled([first, closing])
    value.release()
    expect(await results).toEqual([
      { status: "rejected", reason: failure },
      { status: "fulfilled", value: undefined },
    ])
    await flushPersisted()
    expect(value.writes).toHaveLength(2)
    expect(await value.driver.get(value.key)).toBe(JSON.stringify({ enabled: true, label: "unsent edit" }))
  })

  test("a failed in-flight draft write rejects every joiner without a second attempt", async () => {
    const failure = new Error("shared write refused")
    const value = draft("joined-failure", "upload", failure)
    const owner = value.mount()

    try {
      await owner.init
      owner.set({ label: "x".repeat(draftTextThreshold) })
      const first = flushPersisted()
      await value.started
      const results = Promise.allSettled([first, flushPersisted()])
      value.release()
      expect(await results).toEqual([
        { status: "rejected", reason: failure },
        { status: "rejected", reason: failure },
      ])
      expect(value.writes).toHaveLength(1)
      await flushPersisted()
      expect(value.writes).toHaveLength(2)
    } finally {
      value.release()
      owner.dispose()
    }
  })

  test("a draft reverted to the in-flight value shares its failure through close", async () => {
    const failure = new Error("unchanged draft refused")
    const value = draft("same-on-close", "upload", failure)
    const owner = value.mount()
    await owner.init
    const label = "x".repeat(draftTextThreshold)
    owner.set({ label })
    const first = flushPersisted()
    await value.started
    owner.set({ label: "temporary" })
    owner.set({ label })
    const joined = flushPersisted()
    owner.dispose()
    const closing = Promise.allSettled([first, joined, flushPersisted()])
    const next = value.mount()

    try {
      value.release()
      const results = await closing
      await next.init
      await flushPersisted()
      expect(value.writes).toHaveLength(1)
      expect(await value.driver.get(value.key)).toBeNull()
      expect(next.state.label).toBe("default")
      expect(results).toEqual([
        { status: "rejected", reason: failure },
        { status: "rejected", reason: failure },
        { status: "rejected", reason: failure },
      ])
    } finally {
      value.release()
      next.dispose()
    }
  })

  test("a flush waiting on draft migration observes the failed closing write after reopen", async () => {
    const failure = new Error("final draft refused")
    const value = draft("flush-during-migration", "upload", failure, 2)
    const source = JSON.stringify({ oldLabel: "x".repeat(draftTextThreshold) })
    localStorage.setItem(value.key, source)
    const owner = value.mount()
    await value.started
    owner.set({ label: "accepted" })
    // The explicit flush waits for initialization. A page flush can write before it finishes.
    const requested = Promise.allSettled([owner.flush()])
    const first = flushPersisted()
    owner.set({ label: "refused" })
    const joined = flushPersisted()
    owner.dispose()
    const closing = Promise.allSettled([first, joined, flushPersisted()])
    const next = value.mount()

    try {
      expect(await closing).toEqual([
        { status: "fulfilled", value: undefined },
        { status: "rejected", reason: failure },
        { status: "rejected", reason: failure },
      ])
      await next.init
      expect(next.state.label).toBe("accepted")
      next.set({ label: "reopened" })
      await next.flush()
      value.release()
      const result = await requested
      await flushPersisted()
      expect(value.writes).toEqual([
        '{"enabled":true,"label":"accepted"}',
        '{"enabled":true,"label":"refused"}',
        '{"enabled":true,"label":"reopened"}',
      ])
      expect(await value.driver.get(value.key)).toBe('{"enabled":true,"label":"reopened"}')
      expect(localStorage.getItem(value.key)).toBe(source)
      expect(result).toEqual([{ status: "rejected", reason: failure }])
    } finally {
      value.release()
      next.dispose()
      localStorage.removeItem(value.key)
    }
  })

  test("a failed edit from a released draft cannot reappear on a later page flush", async () => {
    const failure = new Error("late edit refused")
    const value = draft("released-edit", "upload", failure)
    const owner = value.mount()
    await owner.init
    owner.dispose()
    // A captured composer can still receive a completed attachment after unmount.
    owner.set({ label: "late edit" })
    await expect(flushPersisted()).rejects.toBe(failure)
    const next = value.mount()

    try {
      await next.init
      next.set({ label: "new owner" })
      await next.flush()
      await flushPersisted()
      expect(value.writes).toEqual(['{"enabled":true,"label":"late edit"}', '{"enabled":true,"label":"new owner"}'])
      expect(await value.driver.get(value.key)).toBe('{"enabled":true,"label":"new owner"}')
    } finally {
      next.dispose()
    }
  })

  test("a queued closing edit cannot recreate an explicitly removed draft", async () => {
    const value = draft("discard", "upload")
    const target = Persist.prompt(Persist.draft("discard", "prompt"))
    const key = `${target.storage}:${target.key}`
    const original = '{"enabled":true,"label":"existing"}'
    await value.driver.set(key, original, true)
    const owner = value.mount(target)
    await owner.init
    owner.set({ label: "x".repeat(draftTextThreshold) })
    const first = flushPersisted()
    await value.started
    owner.set({ label: "queued before discard" })
    owner.dispose()
    removePersisted(target, value.platform)
    const removed = await value.driver.get(key)
    const closing = flushPersisted()
    value.release()
    await Promise.all([first, closing])
    await flushPersisted()
    expect(removed).toBeNull()
    expect(value.writes).toEqual([original])
    expect(await value.driver.get(key)).toBeNull()
  })

  test("a post-migration draft read cannot hydrate a disposed owner", async () => {
    const value = draft("disposed-reload", "reload")
    localStorage.setItem(value.key, JSON.stringify({ oldLabel: "migrated" }))
    const owner = value.mount()
    await value.started
    owner.dispose()
    const next = value.mount()

    try {
      expect(localStorage.getItem(value.key)).toBeNull()
      next.set({ label: "new owner" })
      await flushPersisted()
      value.release()
      await Promise.all([owner.init, next.init])
      expect(owner.state.label).toBe("default")
      expect(next.state.label).toBe("new owner")
      expect(await value.driver.get(value.key)).toBe('{"enabled":true,"label":"new owner"}')
    } finally {
      value.release()
      next.dispose()
      localStorage.removeItem(value.key)
    }
  })

  test("a released store leaves a pending previous key for the next owner", async () => {
    const source = Promise.withResolvers<string>()
    const started = Promise.withResolvers<void>()
    const storage = desktop()
    const target = { ...Persist.global("released"), previousKey: "previous" }
    const original = JSON.stringify({ oldLabel: "original" })
    storage.values.set("previous", original)
    storage.platform.storage = () => ({
      getItem: async (key) => {
        if (key !== "previous") return null
        started.resolve()

        return source.promise
      },
      setItem: async (key, value) => void storage.values.set(key, value),
      removeItem: async (key) => void storage.values.delete(key),
    })

    const owner = createRoot((dispose) => ({ dispose, state: persisted(target, Stored, initial, storage.platform) }))
    await started.promise
    owner.dispose()
    source.resolve(original)
    await owner.state[3].promise
    expect(Object.fromEntries(storage.values)).toEqual({ previous: original })
    expect(owner.state[0]).toEqual(initial)
  })

  test.each([
    { target: "cache-direct", key: "cache-direct" },
    { target: Persist.global("cache-scoped"), key: "omnixa.global.dat:cache-scoped" },
  ])("a successful read observes a peer deletion of $key", ({ target, key }) => {
    const previous = { enabled: false, label: "old" }
    localStorage.setItem(key, JSON.stringify(previous))

    createRoot((dispose) => {
      const [state] = persisted(target, Current, initial, web)
      expect(state).toEqual(previous)
      dispose()
    })

    // A peer removes the key without going through this window's in-memory cache.
    localStorage.removeItem(key)
    createRoot((dispose) => {
      const [state] = persisted(target, Current, initial, web)
      dispose()
      expect(state).toEqual(initial)
    })
  })

  test("a full or failing storage scope stops writing without disabling other scopes", () => {
    const full = Persist.workspace("/schema-storage-full", "state")
    const failing = Persist.workspace("/schema-storage-failing", "state")
    const healthy = Persist.workspace("/schema-storage-healthy", "state")
    const direct = "schema-storage-direct"
    const values = new Map<string, string>()
    const attempts: string[] = []

    const storage: Storage = {
      get length() {
        return values.size
      },
      key: (index) => [...values.keys()][index] ?? null,
      clear: () => values.clear(),
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        attempts.push(key)

        if (key.startsWith(`${full.storage}:`)) throw new DOMException("quota", "QuotaExceededError")

        if (key.startsWith(`${failing.storage}:`)) throw new Error("storage set failed")
        values.set(key, value)
      },
      removeItem: (key) => void values.delete(key),
    }

    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true })

    try {
      createRoot((dispose) => {
        const [, setFull] = persisted(full, Current, initial, web)
        const [, setFailing] = persisted(failing, Current, initial, web)

        const count = () => ({
          full: attempts.filter((key) => key === `${full.storage}:${full.key}`).length,
          failing: attempts.filter((key) => key === `${failing.storage}:${failing.key}`).length,
        })

        setFull("label", "full")
        setFailing("label", "first")
        flushPersisted()
        const first = count()
        expect(first.full).toBeGreaterThan(0)
        expect(first.failing).toBeGreaterThan(0)
        setFull("label", "full again")
        setFailing("label", "second")
        flushPersisted()
        expect(count()).toEqual(first)

        const [, setHealthy] = persisted(healthy, Current, initial, web)
        const [, setDirect] = persisted(direct, Current, initial, web)
        setHealthy("label", "healthy")
        setDirect("label", "direct")
        flushPersisted()
        expect(values.get(`${healthy.storage}:${healthy.key}`)).toBe(
          JSON.stringify({ enabled: true, label: "healthy" }),
        )
        expect(values.get(direct)).toBe(JSON.stringify({ enabled: true, label: "direct" }))
        dispose()
      })
      expect(values.has(`${full.storage}:${full.key}`)).toBe(false)
      createRoot((dispose) => {
        const [state] = persisted(full, Current, initial, web)
        expect(state).toEqual(initial)
        dispose()
      })
    } finally {
      Object.defineProperty(globalThis, "localStorage", original)
    }
  })

  test("cross-window updates use the same migration and validation boundary", async () => {
    const target = { ...Persist.global("schema-sync-channel"), sync: true }
    const channel = new BroadcastChannel(`omnixa.persist:${target.storage}:${target.key}`)
    const received = Promise.withResolvers<void>()
    const values: unknown[] = []

    const root = createRoot((dispose) => {
      const [state] = persisted(target, Stored, initial, web)
      createComputed(() => {
        values.push({ enabled: state.enabled, label: state.label })

        if (state.label === "from another window") received.resolve()
      })

      return { dispose, state }
    })

    try {
      channel.postMessage({ key: target.key, newValue: JSON.stringify({ enabled: "false", label: "recovered" }) })
      channel.postMessage({ key: target.key, newValue: JSON.stringify({ oldLabel: "from another window" }) })
      await received.promise
      expect(root.state).toEqual({ enabled: true, label: "from another window" })
      expect(values).toContainEqual({ enabled: true, label: "recovered" })
      expect(values).toContainEqual({ enabled: true, label: "from another window" })
    } finally {
      channel.close()
      root.dispose()
    }
  })
})
