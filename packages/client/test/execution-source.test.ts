import { describe, expect, spyOn, test } from "bun:test"
import { createRoot } from "solid-js"
import { createData } from "../src/solid/data"
import { Omnixa, type ExecutionSourceCatalogEntry } from "../src/promise"

const builtinEntry: ExecutionSourceCatalogEntry = {
  id: "builtin",
  contributionID: "builtin:builtin",
  pluginID: "builtin",
  localID: "builtin",
  name: "Omnixa Built-in",
  description: "Built-in runner",
  kind: "builtin",
  enabled: true,
  verifiedProducer: true,
  activationRevision: "rev-1",
  availability: { status: "ready" },
  capabilities: {
    persistentSession: "supported",
    resume: "supported",
    nativeInject: "supported",
    inlineHandoff: "supported",
    historyRead: "supported",
    historyPagination: "supported",
    attachments: { inlineBytes: "supported", serverPath: "supported", remoteUpload: "supported" },
    permissions: {
      command: "omnixa_intercept",
      fileWrite: "omnixa_intercept",
      permissionsApproval: "omnixa_intercept",
      userInput: "native",
      mcpElicitation: "native",
      dynamicTool: "native",
    },
    cancel: "supported",
    steer: "supported",
    readResult: "supported",
    nativeFork: "supported",
    nativeDelete: "supported",
    usage: "supported",
  },
  instances: [{ id: "builtin", label: "Built-in", connection: { mode: "native_default" }, available: true }],
  models: [],
}

const sampleCatalog: ExecutionSourceCatalogEntry[] = [
  builtinEntry,
  {
    id: "codex",
    contributionID: "builtin:codex",
    pluginID: "builtin",
    localID: "codex",
    name: "Codex",
    description: "Codex app-server",
    kind: "external",
    enabled: true,
    verifiedProducer: true,
    activationRevision: "rev-1",
    availability: { status: "ready" },
    capabilities: {
      persistentSession: "supported",
      resume: "supported",
      nativeInject: "supported",
      inlineHandoff: "supported",
      historyRead: "supported",
      historyPagination: "supported",
      attachments: { inlineBytes: "supported", serverPath: "supported", remoteUpload: "unsupported" },
      permissions: {
        command: "omnixa_intercept",
        fileWrite: "omnixa_intercept",
        permissionsApproval: "omnixa_intercept",
        userInput: "omnixa_intercept",
        mcpElicitation: "omnixa_intercept",
        dynamicTool: "omnixa_intercept",
      },
      cancel: "supported",
      steer: "unsupported",
      readResult: "supported",
      nativeFork: "unsupported",
      nativeDelete: "unsupported",
      usage: "supported",
    },
    instances: [{ id: "native", label: "Native CLI", connection: { mode: "native_default" }, available: true }],
    models: [{ id: "gpt-5.2-codex", name: "GPT-5.2 Codex", isDefault: true }],
    cliVersion: "0.162.1",
  },
]

describe("Client solid data execution-source catalog & stale response isolation (A16, A27)", () => {
  test("syncs executionSource catalog, toggles enabled state, and discards stale responses after client swap", async () => {
    let resolveSlowToggle:
      | ((value: {
          location: { directory: string; project: { id: string; directory: string } }
          data: ExecutionSourceCatalogEntry[]
        }) => void)
      | undefined
    const locationA = { directory: "/repo/a", project: { id: "proj_a", directory: "/repo/a" } }
    const locationB = { directory: "/repo/b", project: { id: "proj_b", directory: "/repo/b" } }

    const clientA = Omnixa.make({ baseUrl: "http://omnixa-a.local" })
    spyOn(clientA["server.executionSource"], "list").mockImplementation(async () => ({
      location: locationA,
      data: sampleCatalog,
    }))
    spyOn(clientA["server.executionSource"], "setEnabled").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSlowToggle = resolve
        }),
    )

    const clientB = Omnixa.make({ baseUrl: "http://omnixa-b.local" })
    spyOn(clientB["server.executionSource"], "list").mockImplementation(async () => ({
      location: locationB,
      data: [builtinEntry],
    }))

    let activeClient = clientA

    const result = await createRoot(async (dispose) => {
      try {
        const data = createData({
          api: () => activeClient,
          directory: "/repo/a",
          event: {
            on: () => () => {},
            listen: () => () => {},
          },
        })

        await data.location.executionSource.sync({ directory: "/repo/a" })
        expect(data.location.executionSource.list({ directory: "/repo/a" })?.map((e) => e.id)).toEqual([
          "builtin",
          "codex",
        ])

        // Start a slow setEnabled on clientA, then swap to clientB before clientA responds
        const slowPromise = data.location.executionSource.setEnabled("codex", false, { directory: "/repo/a" })
        activeClient = clientB

        resolveSlowToggle?.({
          location: locationA,
          data: sampleCatalog.map((entry) =>
            entry.id === "codex"
              ? { ...entry, enabled: false, availability: { status: "disabled" as const, reason: "Disabled" } }
              : entry,
          ),
        })
        await slowPromise

        // Stale response from clientA MUST NOT overwrite the store after active client changed!
        expect(
          data.location.executionSource.list({ directory: "/repo/a" })?.find((e) => e.id === "codex")?.enabled,
        ).toBe(true)
        return true
      } finally {
        dispose()
      }
    })

    expect(result).toBe(true)
  })

  test("syncs global preferences, guards pre-write GET & client swap, and invalidates on SSE settings.changed and reconnect", async () => {
    const locationA = { directory: "/repo/a", project: { id: "proj_a", directory: "/repo/a" } }
    const locationB = { directory: "/repo/b", project: { id: "proj_b", directory: "/repo/b" } }

    let resolveSlowPrefGet: ((value: { showInComposer: boolean }) => void) | undefined
    let prefState = { showInComposer: true }
    let listCallsA = 0
    let listCallsB = 0
    let prefGetCalls = 0
    type ListenHandler = Parameters<Parameters<typeof createData>[0]["event"]["listen"]>[0]
    type ListenEvent = Parameters<ListenHandler>[0]["details"]
    const listeners = new Set<ListenHandler>()

    const emit = (details: ListenEvent) => {
      for (const handler of listeners) {
        handler({ name: "global", details })
      }
    }

    const clientA = Omnixa.make({ baseUrl: "http://omnixa-a.local" })
    spyOn(clientA["server.executionSource"], "getPreferences").mockImplementation(() => {
      prefGetCalls += 1
      if (prefGetCalls === 1) {
        return new Promise((resolve) => {
          resolveSlowPrefGet = resolve
        })
      }
      return Promise.resolve({ ...prefState })
    })
    spyOn(clientA["server.executionSource"], "setPreferences").mockImplementation(async (input) => {
      prefState = { showInComposer: input.showInComposer }
      return { ...prefState }
    })
    spyOn(clientA["server.executionSource"], "list").mockImplementation(async (input) => {
      const dir = input?.location?.directory
      if (dir === "/repo/b") {
        listCallsB += 1
        return { location: locationB, data: sampleCatalog }
      }
      listCallsA += 1
      return { location: locationA, data: sampleCatalog }
    })

    const clientB = Omnixa.make({ baseUrl: "http://omnixa-b.local" })
    spyOn(clientB["server.executionSource"], "getPreferences").mockImplementation(async () => ({
      showInComposer: true,
    }))
    spyOn(clientB["server.executionSource"], "setPreferences").mockImplementation(async (input) => ({
      showInComposer: input.showInComposer,
    }))

    let activeClient = clientA

    const result = await createRoot(async (dispose) => {
      try {
        const data = createData({
          api: () => activeClient,
          directory: "/repo/a",
          event: {
            on: () => () => {},
            listen: (handler) => {
              listeners.add(handler)
              return () => listeners.delete(handler)
            },
          },
        })

        // 1) Pre-write GET racing with set(false) must NOT overwrite set(false)
        const slowGet = data.executionSource.preferences.sync()
        await data.executionSource.preferences.set({ showInComposer: false })
        expect(data.executionSource.preferences.get()).toEqual({ showInComposer: false })

        resolveSlowPrefGet?.({ showInComposer: true })
        await slowGet
        expect(data.executionSource.preferences.get()).toEqual({ showInComposer: false })

        // 2) Global execution_source.settings.changed { scope: "preferences" } refreshes preferences
        prefState = { showInComposer: true }
        emit({
          id: "evt_pref_1",
          created: Date.now(),
          type: "execution_source.settings.changed",
          data: { scope: "preferences" },
        })
        await Promise.resolve()
        await Promise.resolve()
        expect(data.executionSource.preferences.get()).toEqual({ showInComposer: true })

        // 3) Global execution_source.settings.changed { scope: "catalog" } refreshes all cached Locations on same Server
        await data.location.executionSource.sync({ directory: "/repo/a" })
        await data.location.executionSource.sync({ directory: "/repo/b" })
        const beforeA = listCallsA
        const beforeB = listCallsB
        emit({
          id: "evt_cat_1",
          created: Date.now(),
          type: "execution_source.settings.changed",
          data: { scope: "catalog" },
        })
        await Promise.resolve()
        await Promise.resolve()
        expect(listCallsA).toBeGreaterThan(beforeA)
        expect(listCallsB).toBeGreaterThan(beforeB)

        // 4) Reconnect (server.connected) re-reads preferences and cached catalogs
        const prefBeforeReconnect = prefGetCalls
        const listBeforeReconnect = listCallsA
        prefState = { showInComposer: false }
        emit({
          id: "evt_conn_1",
          created: Date.now(),
          type: "server.connected",
          data: {},
        })
        await Promise.resolve()
        await Promise.resolve()
        expect(prefGetCalls).toBeGreaterThan(prefBeforeReconnect)
        expect(listCallsA).toBeGreaterThan(listBeforeReconnect)
        expect(data.executionSource.preferences.get()).toEqual({ showInComposer: false })

        // 5) Client swap rejects stale preference response
        let resolveStaleSet: ((value: { showInComposer: boolean }) => void) | undefined
        spyOn(clientA["server.executionSource"], "setPreferences").mockImplementation(
          () =>
            new Promise((resolve) => {
              resolveStaleSet = resolve
            }),
        )
        const staleSet = data.executionSource.preferences.set({ showInComposer: true })
        activeClient = clientB
        resolveStaleSet?.({ showInComposer: true })
        await staleSet
        expect(data.executionSource.preferences.get()).toEqual({ showInComposer: false })
        return true
      } finally {
        dispose()
      }
    })

    expect(result).toBe(true)
  })

  test("global catalog invalidation covers in-flight first-load Locations and late POST receipts cannot overwrite newer SSE preferences", async () => {
    const locationFirst = { directory: "/repo/first", project: { id: "proj_first", directory: "/repo/first" } }
    let resolveFirstCatalogGet:
      | ((value: {
          location: { directory: string; project: { id: string; directory: string } }
          data: ExecutionSourceCatalogEntry[]
        }) => void)
      | undefined
    let resolveSlowPrefPost: ((value: { showInComposer: boolean }) => void) | undefined
    let listCalls = 0
    let prefServerValue = { showInComposer: true }

    type ListenHandler = Parameters<Parameters<typeof createData>[0]["event"]["listen"]>[0]
    type ListenEvent = Parameters<ListenHandler>[0]["details"]
    const listeners = new Set<ListenHandler>()
    const emit = (details: ListenEvent) => {
      for (const handler of listeners) {
        handler({ name: "global", details })
      }
    }

    const client = Omnixa.make({ baseUrl: "http://omnixa-race.local" })
    spyOn(client["server.executionSource"], "list").mockImplementation(() => {
      listCalls += 1
      if (listCalls === 1) {
        return new Promise((resolve) => {
          resolveFirstCatalogGet = resolve
        })
      }
      return Promise.resolve({
        location: locationFirst,
        data: sampleCatalog.map((entry) =>
          entry.id === "codex"
            ? { ...entry, enabled: false, availability: { status: "disabled" as const, reason: "Disabled" } }
            : entry,
        ),
      })
    })
    spyOn(client["server.executionSource"], "getPreferences").mockImplementation(async () => ({
      ...prefServerValue,
    }))
    spyOn(client["server.executionSource"], "setPreferences").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSlowPrefPost = resolve
        }),
    )

    const result = await createRoot(async (dispose) => {
      try {
        const data = createData({
          api: () => client,
          directory: "/repo/first",
          event: {
            on: () => () => {},
            listen: (handler) => {
              listeners.add(handler)
              return () => listeners.delete(handler)
            },
          },
        })

        // 1) In-flight first catalog load (not yet in store.location) receives global settings.changed { scope: "catalog" }
        const firstSync = data.location.executionSource.sync({ directory: "/repo/first" })
        expect(data.location.executionSource.list({ directory: "/repo/first" })).toBeUndefined()

        emit({
          id: "evt_cat_inflight",
          created: Date.now(),
          type: "execution_source.settings.changed",
          data: { scope: "catalog" },
        })

        // Late first GET resolves with stale enabled: true -> must be discarded in favor of replacement GET (enabled: false)
        resolveFirstCatalogGet?.({ location: locationFirst, data: sampleCatalog })
        await firstSync
        await Promise.resolve()
        await Promise.resolve()
        expect(listCalls).toBe(2)
        expect(
          data.location.executionSource.list({ directory: "/repo/first" })?.find((e) => e.id === "codex")?.enabled,
        ).toBe(false)

        // 2) Slow POST { showInComposer: false } races with another client's SSE update to { showInComposer: true }
        const slowPost = data.executionSource.preferences.set({ showInComposer: false })
        prefServerValue = { showInComposer: true }
        emit({
          id: "evt_pref_newer",
          created: Date.now(),
          type: "execution_source.settings.changed",
          data: { scope: "preferences" },
        })
        await Promise.resolve()
        await Promise.resolve()
        expect(data.executionSource.preferences.get()).toEqual({ showInComposer: true })

        // Delayed earlier POST receipt resolves with false -> MUST NOT overwrite newer true!
        resolveSlowPrefPost?.({ showInComposer: false })
        await slowPost
        expect(data.executionSource.preferences.get()).toEqual({ showInComposer: true })
        return true
      } finally {
        dispose()
      }
    })

    expect(result).toBe(true)
  })
})
