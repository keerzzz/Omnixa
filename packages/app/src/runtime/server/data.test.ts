import { expect, test } from "bun:test"
import type { SessionInfo } from "@omnixa/client/promise"
import { createData } from "@omnixa/client/solid"
import { createRoot } from "solid-js"
import { renameSession } from "@/session/title"
import { createOmnixaEventSource, createServerTransport } from "./client"
import { createDesktopData, createSessionMutations } from "./data"

const session = { id: "ses_test" } as SessionInfo

test("keeps a successful removal applied until its event arrives", async () => {
  const release = Promise.withResolvers<void>()
  const mutation = createSessionMutations(async () => release.promise)

  const request = mutation.remove(session.id)
  expect(mutation.apply([session])).toEqual([])
  release.resolve()
  await request
  expect(mutation.apply([session])).toEqual([])

  mutation.deleted(session.id)
  expect(mutation.apply([session])).toEqual([session])
})

test("rolls back a failed removal", async () => {
  const release = Promise.withResolvers<void>()

  const mutation = createSessionMutations(async () => {
    await release.promise
    throw new Error("offline")
  })

  const request = mutation.remove(session.id)
  expect(mutation.apply([session])).toEqual([])
  release.resolve()
  await expect(request).rejects.toThrow("offline")
  expect(mutation.apply([session])).toEqual([session])
})

function titleFixture() {
  const created = Date.now() - 10_000
  const info = {
    id: session.id,
    title: "Original",
    projectID: "project",
    location: { directory: "/project" },
    model: { providerID: "provider", id: "canonical" },
    selectionRevision: 2,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created, updated: created },
  } satisfies SessionInfo
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const saving = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<Response>()
  const refreshing = Promise.withResolvers<void>()
  const refresh = Promise.withResolvers<Response>()
  const requests: Request[] = []
  return createRoot((dispose) => {
    const events = createOmnixaEventSource()
    const sdk = createServerTransport({
      http: { url: "http://omnixa.local" },
      fetch: async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init)
        requests.push(request)
        if (requests.length === 1) {
          const frozen = Response.json({ data: info })
          started.resolve()
          await release.promise

          return frozen
        }
        if (request.method === "PATCH") {
          saving.resolve()

          return reply.promise
        }
        refreshing.resolve()

        return refresh.promise
      },
    })
    const source = createData({
      api: () => sdk.api,
      directory: info.location.directory,
      event: {
        on: (type, handler) => events.event.on(type, handler),
        listen: (handler) => events.event.listen((details) => handler({ name: details.type, details })),
      },
    })
    const data = createDesktopData({ data: source, remove: (sessionID) => sdk.api.session.remove({ sessionID }) })

    return {
      sdk,
      data,
      info,
      started: started.promise,
      release: release.resolve,
      saving: saving.promise,
      reply: reply.resolve,
      emit: (title: string, seq: number) =>
        events.publish({
          id: `evt_title_${seq}`,
          type: "session.renamed",
          created: created + seq,
          durable: { aggregateID: info.id, seq, version: 1 },
          data: { sessionID: info.id, title },
        }),
      async failRefresh() {
        await refreshing.promise
        const joined = data.session.sync(info.id)
        refresh.resolve(new Response("offline", { status: 503 }))
        await expect(joined).rejects.toMatchObject({ reason: "UnexpectedStatus" })
      },
      async check(first: "POST" | "GET", failed = false) {
        const path = "/api/session/" + info.id
        expect(requests.map((request) => [request.method, new URL(request.url).pathname])).toEqual([
          [first, first === "POST" ? "/api/session" : path],
          ["PATCH", path],
          ...(failed ? [] : [["GET", path]]),
        ])
        expect(await requests[1].json()).toEqual({ title: "Saved" })
      },
      dispose() {
        release.resolve()
        reply.resolve(new Response(null, { status: 503 }))
        refresh.resolve(new Response(null, { status: 503 }))
        dispose()
      },
    }
  })
}

test.each(["absent", "before", "settled", "during", "after", "rejected"] as const)(
  "orders a held Session read and a title event around PATCH with %s",
  async (phase) => {
    const ctx = titleFixture()
    const sessions = ctx.data.session
    const id = ctx.info.id
    try {
      sessions.remember(structuredClone(ctx.info))
      sessions.invalidate(id)
      const old = sessions.readback(id)
      await ctx.started
      if (phase !== "absent" && phase !== "after") ctx.emit("Generated", 1)
      expect(sessions.get(id)?.title).toBe("Original")

      const save = renameSession(ctx, ctx.info, "Saved")
      await ctx.saving
      if (phase === "settled") {
        ctx.release()
        await Promise.all([old, sessions.sync(id)])
        expect(sessions.get(id)?.title).toBe("Generated")
      }
      if (phase === "during") ctx.emit("Later", 2)
      if (phase === "rejected") {
        ctx.reply(new Response("offline", { status: 503 }))
        await expect(save).rejects.toMatchObject({ reason: "UnexpectedStatus" })
        ctx.release()
        await Promise.all([old, sessions.sync(id)])
        expect(sessions.get(id)?.title).toBe("Generated")
        await ctx.check("GET", true)

        return
      }
      ctx.reply(new Response(null, { status: 204 }))
      await save
      if (phase !== "during") expect(sessions.get(id)?.title).toBe("Saved")
      if (phase === "after") ctx.emit("Later", 2)
      ctx.release()
      await old
      await ctx.failRefresh()
      await ctx.check("GET")
      expect(sessions.get(id)?.title).toBe(phase === "during" || phase === "after" ? "Later" : "Saved")
    } finally {
      ctx.dispose()
    }
  },
)

test.each(["early", "between", "late"] as const)("keeps a saved title when the create reply is %s", async (order) => {
  const ctx = titleFixture()
  const sessions = ctx.data.session
  const id = ctx.info.id
  const creation = sessions.create({ id, title: ctx.info.title })
  try {
    await ctx.started
    if (order === "early") {
      ctx.release()
      await creation.request
    }
    expect(sessions.creating(id)).toBe(order !== "early")
    const save = renameSession(ctx, sessions.get(id)!, "Saved")
    await ctx.saving
    if (order === "between") {
      ctx.release()
      expect(await creation.request).toEqual(ctx.info)
      expect(sessions.get(id)).toMatchObject(ctx.info)
    }
    ctx.reply(new Response(null, { status: 204 }))
    await save
    await ctx.failRefresh()
    expect(sessions.get(id)?.title).toBe("Saved")
    expect(sessions.creating(id)).toBe(order === "late")
    ctx.release()
    expect(await creation.request).toEqual(ctx.info)
    expect(sessions.creating(id)).toBe(false)
    expect(sessions.get(id)).toMatchObject({ ...ctx.info, title: "Saved" })
    await ctx.check("POST")
  } finally {
    ctx.dispose()
    await Promise.allSettled([creation.request])
  }
})
