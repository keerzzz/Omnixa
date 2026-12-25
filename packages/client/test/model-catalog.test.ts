import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createData, type CreateDataInput } from "../src/solid"
import { Omnixa, type OmnixaEvent } from "../src/promise"

const location = { directory: "/project" }
const accountA = { type: "credential", id: "cred_a" } as const
const accountB = { type: "credential", id: "cred_b" } as const

function fixture(fetch: (request: Request) => Promise<Response>) {
  const listeners = new Set<Parameters<CreateDataInput["event"]["listen"]>[0]>()
  const owner = {
    api: Omnixa.make({ baseUrl: "http://omnixa.local", fetch: (input, init) => fetch(new Request(input, init)) }),
  }
  const setup = createRoot((dispose) => ({
    data: createData({
      api: () => owner.api,
      directory: location.directory,
      event: {
        on: () => () => {},
        listen(handler) {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
    }),
    dispose,
  }))
  return {
    ...setup,
    owner,
    emit(event: OmnixaEvent) {
      listeners.forEach((listener) => listener({ name: event.type, details: event }))
    },
  }
}

test("scoped catalogs isolate provider, connection, Location, and the default composer list", async () => {
  const requests: URL[] = []
  const setup = fixture(async (request) => {
    expect(request.method).toBe("GET")
    const url = new URL(request.url)
    expect(url.pathname).toBe("/api/model")
    requests.push(url)
    const provider = url.searchParams.get("scope[providerID]") ?? "default"
    const connection =
      url.searchParams.get("scope[connection][id]") ?? url.searchParams.get("scope[connection][name]") ?? "active"
    const directory = url.searchParams.get("location[directory]") ?? location.directory
    return Response.json({
      location: { directory },
      data: [
        {
          id: `${provider}/${connection}/${directory}`,
          name: url.searchParams.get("scope[connection][type]") ?? "default",
        },
      ],
    })
  })
  try {
    await setup.data.location.model.sync()
    const initial = setup.data.location.model.list()
    await Promise.all([
      setup.data.location.model.catalog.sync("custom", accountA),
      setup.data.location.model.catalog.sync("custom", accountB),
      setup.data.location.model.catalog.sync("another", accountA),
      setup.data.location.model.catalog.sync("custom", accountA, { directory: "/other" }),
      setup.data.location.model.catalog.sync("custom", { type: "env", name: accountA.id }),
    ])
    expect(requests).toHaveLength(6)
    expect(setup.data.location.model.list()).toBe(initial)
    expect(initial?.[0]?.id).toBe("default/active//project")
    expect(setup.data.location.model.catalog.get("custom", accountA)?.[0]?.id).toBe("custom/cred_a//project")
    expect(setup.data.location.model.catalog.get("custom", accountA)?.[0]?.name).toBe("credential")
    expect(setup.data.location.model.catalog.get("custom", { type: "env", name: accountA.id })?.[0]?.name).toBe("env")
    expect(setup.data.location.model.catalog.get("custom", accountB)?.[0]?.id).toBe("custom/cred_b//project")
    expect(setup.data.location.model.catalog.get("another", accountA)?.[0]?.id).toBe("another/cred_a//project")
    expect(setup.data.location.model.catalog.get("custom", accountA, { directory: "/other" })?.[0]?.id).toBe(
      "custom/cred_a//other",
    )
    await Promise.all([
      setup.data.location.model.catalog.sync("custom", accountA),
      setup.data.location.model.catalog.sync("custom", accountB),
    ])
    expect(requests).toHaveLength(6)
    await setup.data.location.model.catalog.sync("custom", accountA, { ...location, workspaceID: "workspace" })
    expect(requests).toHaveLength(7)
  } finally {
    setup.dispose()
  }
})

test("connection events refresh only the observed matching catalog", async () => {
  const requests: string[] = []
  const setup = fixture(async (request) => {
    const url = new URL(request.url)
    requests.push(url.searchParams.get("scope[connection][id]") ?? "default")
    return Response.json({ location, data: [] })
  })
  const event: OmnixaEvent = {
    id: "evt_catalog_b",
    type: "provider.discovery.updated",
    location,
    data: { providerID: "custom", connection: accountB },
  }
  try {
    setup.emit(event)
    expect(requests).toEqual([])
    await Promise.all([
      setup.data.location.model.catalog.sync("custom", accountA),
      setup.data.location.model.catalog.sync("custom", accountB),
    ])
    setup.emit(event)
    await setup.data.location.model.catalog.sync("custom", accountB)
    expect(requests).toEqual([accountA.id, accountB.id, accountB.id])
  } finally {
    setup.dispose()
  }
})

test("an invalidated catalog read cannot publish over its replacement", async () => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<Response>()
  let requests = 0
  const setup = fixture(async () => {
    requests++
    if (requests > 1) return Response.json({ location, data: [{ id: "current" }] })
    started.resolve()
    return release.promise
  })
  try {
    const before = setup.data.location.model.catalog.sync("custom", accountA)
    await started.promise
    setup.data.location.model.catalog.invalidate("custom", accountA)
    const after = setup.data.location.model.catalog.sync("custom", accountA)
    release.resolve(Response.json({ location, data: [{ id: "stale" }] }))
    await Promise.all([before, after])
    expect(requests).toBe(2)
    expect(setup.data.location.model.catalog.get("custom", accountA)?.[0]?.id).toBe("current")
  } finally {
    release.resolve(Response.json({ location, data: [] }))
    setup.dispose()
  }
})

test("an in-flight catalog read retains its connection when the caller changes the binding", async () => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<Response>()
  const connection = { type: "credential" as const, id: String(accountA.id) }
  const setup = fixture(async (request) => {
    if (new URL(request.url).searchParams.get("scope[connection][id]") === accountB.id)
      return Response.json({ location, data: [{ id: "account-B" }] })
    started.resolve()
    return release.promise
  })
  try {
    const before = setup.data.location.model.catalog.sync("custom", connection)
    await started.promise
    connection.id = accountB.id
    await setup.data.location.model.catalog.sync("custom", accountB)
    release.resolve(Response.json({ location, data: [{ id: "account-A" }] }))
    await before
    expect(setup.data.location.model.catalog.get("custom", accountB)?.[0]?.id).toBe("account-B")
    expect(setup.data.location.model.catalog.get("custom", accountA)?.[0]?.id).toBe("account-A")
  } finally {
    release.resolve(Response.json({ location, data: [] }))
    setup.dispose()
  }
})

test("replacing Server hides prior catalog values and rejects pending publication", async () => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<Response>()
  const replacementStarted = Promise.withResolvers<void>()
  const replacementRelease = Promise.withResolvers<Response>()
  let requests = 0
  const setup = fixture(async () => {
    requests++
    if (requests === 1) return Response.json({ location, data: [{ id: "first" }] })
    started.resolve()
    return release.promise
  })
  try {
    await setup.data.location.model.catalog.sync("custom", accountB)
    setup.data.location.model.catalog.invalidate("custom", accountB)
    const before = setup.data.location.model.catalog.sync("custom", accountB)
    await started.promise
    setup.owner.api = Omnixa.make({
      baseUrl: "http://replacement.local",
      fetch: async () => {
        replacementStarted.resolve()
        return replacementRelease.promise
      },
    })
    expect(setup.data.location.model.catalog.get("custom", accountB)).toBeUndefined()
    const after = setup.data.location.model.catalog.sync("custom", accountB)
    await replacementStarted.promise
    release.resolve(Response.json({ location, data: [{ id: "stale" }] }))
    replacementRelease.resolve(Response.json({ location, data: [{ id: "replacement" }] }))
    await Promise.all([before, after])
    expect(setup.data.location.model.catalog.get("custom", accountB)?.[0]?.id).toBe("replacement")
  } finally {
    release.resolve(Response.json({ location, data: [] }))
    replacementRelease.resolve(Response.json({ location, data: [] }))
    setup.dispose()
  }
})
