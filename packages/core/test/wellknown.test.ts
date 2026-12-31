import { expect } from "bun:test"
import { Effect, Fiber, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { KV } from "@omnixa/core/kv"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Bus } from "@omnixa/core/bus"
import { Location } from "@omnixa/core/location"
import { AbsolutePath } from "@omnixa/core/schema"
import { WellKnown } from "@omnixa/core/wellknown"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"

const it = testEffect(FetchHttpClient.layer)
const serviceIt = testEffect(LayerNode.compile(LayerNode.group([WellKnown.node, KV.node, Bus.node])))

it.live("loads embedded and remote configuration", () =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      Bun.serve({
        port: 0,
        fetch(request) {
          const url = new URL(request.url)
          if (url.pathname === "/.well-known/omnixa") {
            return Response.json({
              auth: { command: ["login"], env: "TOKEN" },
              config: { model: "embedded/model" },
              remote_config: {
                url: `${url.origin}/config/{env:TOKEN}`,
                headers: { authorization: "Bearer {env:TOKEN}" },
              },
            })
          }
          if (url.pathname === "/config/secret" && request.headers.get("authorization") === "Bearer secret") {
            return Response.json({ config: { model: "remote/model" } })
          }
          return new Response("Not found", { status: 404 })
        },
      }),
    ),
    (server) =>
      Effect.gen(function* () {
        const origin = server.url.origin
        expect(yield* WellKnown.inspect(`${origin}/`)).toEqual({
          auth: { command: ["login"], env: "TOKEN" },
          config: { model: "embedded/model" },
          remote_config: {
            url: `${origin}/config/{env:TOKEN}`,
            headers: { authorization: "Bearer {env:TOKEN}" },
          },
        })
        expect(yield* WellKnown.resolve({ origin, variables: { TOKEN: "secret" } })).toEqual([
          { model: "embedded/model" },
          { model: "remote/model" },
        ])
      }),
    (server) => Effect.promise(() => server.stop(true)),
  ),
)

serviceIt.live("persists sources in one KV value", () =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      Bun.serve({
        port: 0,
        fetch: () => Response.json({ auth: { command: ["login"], env: "TOKEN" } }),
      }),
    ),
    (server) =>
      Effect.gen(function* () {
        const wellknown = yield* WellKnown.Service
        const kv = yield* KV.Service
        const bus = yield* Bus.Service
        const changed = yield* bus
          .subscribe(WellKnown.Event.Updated)
          .pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped({ startImmediately: true }))
        const entry = yield* wellknown.add(`${server.url.origin}/`)

        expect(entry.origin).toBe(server.url.origin)
        expect(yield* kv.get("wellknown:sources")).toEqual([server.url.origin])
        expect(yield* wellknown.entries()).toEqual([entry])
        expect(yield* Fiber.join(changed)).toHaveLength(1)

        yield* wellknown.remove(server.url.origin)
        expect(yield* kv.get("wellknown:sources")).toEqual([])
        expect(yield* wellknown.entries()).toEqual([])
      }),
    (server) => Effect.promise(() => server.stop(true)),
  ),
)

serviceIt.live("keeps the last registered manifest when a replacement lacks a login method", () =>
  Effect.gen(function* () {
    const wellknown = yield* WellKnown.Service
    const kv = yield* KV.Service
    const manifest = { auth: { command: ["login"], env: "TOKEN" } }
    let valid = true
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: () => Response.json(valid ? manifest : { config: { model: "invalid/model" } }),
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    )
    const origin = server.url.origin
    const original = yield* wellknown.add(origin)
    valid = false
    const failure = yield* wellknown.add(origin).pipe(Effect.flip)
    expect(failure.message).toBe("No authentication method found at " + origin)
    expect(wellknown.snapshot()).toEqual([original])
    expect(yield* kv.get("wellknown:manifest:" + origin)).toEqual(original.manifest)
    expect(yield* kv.get("wellknown:sources")).toEqual([origin])
  }),
)

serviceIt.live("refreshes changed manifests", () =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      let command = "first"
      return {
        server: Bun.serve({
          port: 0,
          fetch: () => Response.json({ auth: { command: [command], env: "TOKEN" } }),
        }),
        update: () => {
          command = "second"
        },
      }
    }),
    ({ server, update }) =>
      Effect.gen(function* () {
        const wellknown = yield* WellKnown.Service
        const bus = yield* Bus.Service
        yield* wellknown.add(server.url.origin)
        expect(yield* wellknown.refresh()).toBe(false)

        const a = Location.Service.of(location({ directory: AbsolutePath.make("/fixture/a") }))
        const b = Location.Service.of(location({ directory: AbsolutePath.make("/fixture/b") }))
        const changed = yield* bus
          .subscribe(WellKnown.Event.Updated)
          .pipe(
            Stream.take(1),
            Stream.runCollect,
            Effect.provideService(Location.Service, b),
            Effect.forkScoped({ startImmediately: true }),
          )
        update()
        expect(yield* wellknown.refresh().pipe(Effect.provideService(Location.Service, a))).toBe(true)
        expect(yield* Fiber.join(changed)).toHaveLength(1)
        expect(wellknown.snapshot()[0]?.manifest.auth?.command).toEqual(["second"])
      }),
    ({ server }) => Effect.promise(() => server.stop(true)),
  ),
)

for (const phase of ["manifest", "manifest-error", "config", "re-register"] as const) {
  serviceIt.live(`discards a late wellknown ${phase} response after removal`, () =>
    Effect.gen(function* () {
      const wellknown = yield* WellKnown.Service
      const kv = yield* KV.Service
      const manifest = phase === "manifest" || phase === "manifest-error"
      const started = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            async fetch(request) {
              const url = new URL(request.url)
              if (url.pathname === (manifest ? "/.well-known/omnixa" : "/config")) {
                started.resolve()
                await release.promise
                if (phase === "manifest-error") return new Response(null, { status: 404 })
              }
              if (url.pathname === "/config") return Response.json({ model: "old/model" })
              return Response.json({
                auth: { command: ["login"], env: "TOKEN" },
                remote_config: { url: `${url.origin}/config` },
              })
            },
          }),
        ),
        (server) =>
          Effect.promise(() => {
            release.resolve()
            return server.stop(true)
          }),
      )
      const origin = server.url.origin
      if (manifest) yield* kv.set("wellknown:sources", [origin])
      const pending = yield* Effect.gen(function* () {
        if (manifest) return yield* wellknown.entries()
        const entry = yield* wellknown.add(origin)
        return yield* wellknown.resolve(entry, {})
      }).pipe(Effect.forkScoped())
      yield* Effect.promise(() => started.promise)
      yield* wellknown.remove(origin)
      const replacement = yield* wellknown.add(phase === "re-register" ? origin : `${origin}/other`)
      release.resolve()
      expect(yield* Fiber.join(pending)).toEqual(manifest ? [replacement] : [])
      expect(wellknown.snapshot()).toEqual([replacement])
      expect(yield* kv.get("wellknown:sources")).toEqual([replacement.origin])
      expect(yield* kv.get(`wellknown:manifest:${origin}`)).toEqual(
        phase === "re-register" ? replacement.manifest : undefined,
      )
      expect(yield* wellknown.cached(origin)).toEqual([])
    }),
  )
}

for (const status of [
  [404, 200],
  [200, 404],
]) {
  serviceIt.live(`stops at the first cold manifest error in ${status.join(" then ")}`, () =>
    Effect.gen(function* () {
      const wellknown = yield* WellKnown.Service
      const kv = yield* KV.Service
      const requests: string[] = []
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch(request) {
              const path = new URL(request.url).pathname
              requests.push(path)
              return Response.json({ config: { model: "first/model" } }, { status: status[requests.length - 1] })
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const origins = [server.url.origin + "/first", server.url.origin + "/second"]
      yield* kv.set("wellknown:sources", origins)

      const error = yield* wellknown.entries().pipe(Effect.flip)
      const failed = status.indexOf(404)
      expect(error.message).toBe(`Failed to load wellknown manifest from ${origins[failed]}/.well-known/omnixa`)
      expect(requests).toEqual(["/first/.well-known/omnixa", "/second/.well-known/omnixa"].slice(0, failed + 1))
      expect(wellknown.snapshot()).toEqual([])
      expect(yield* kv.get("wellknown:sources")).toEqual(origins)
      expect(yield* kv.get(`wellknown:manifest:${origins[failed]}`)).toBeUndefined()
      if (failed === 1)
        expect(yield* kv.get(`wellknown:manifest:${origins[0]}`)).toEqual({ config: { model: "first/model" } })
    }),
  )
}

serviceIt.live("preserves unchanged registrations and the latest cached config across manifest refresh", () =>
  Effect.gen(function* () {
    const wellknown = yield* WellKnown.Service
    let model = "old/model"
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch(request) {
            return Response.json({
              auth: { command: ["login"], env: "TOKEN" },
              config: { model: new URL(request.url).pathname.startsWith("/stable/") ? "stable/model" : model },
            })
          },
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    )
    const original = yield* wellknown.add(server.url.origin)
    const stable = yield* wellknown.add(server.url.origin + "/stable")
    expect(yield* wellknown.resolve(original, {})).toEqual([{ model }])
    model = "new/model"
    expect(yield* wellknown.refresh()).toBe(true)
    const current = wellknown.snapshot().find((entry) => entry.origin === original.origin)
    if (!current) {
      yield* Effect.die(new Error("Missing refreshed wellknown source"))
      return
    }
    expect(yield* wellknown.resolve(current, {})).toEqual([{ model }])
    expect({
      unchanged: yield* wellknown.resolve(stable, {}),
      superseded: yield* wellknown.resolve(original, {}),
      cached: yield* wellknown.cached(original.origin),
    }).toEqual({ unchanged: [{ model: "stable/model" }], superseded: [{ model }], cached: [{ model }] })
  }),
)

for (const offline of [false, true]) {
  serviceIt.live(
    `keeps the published cold snapshot and KV in sync with an overlapping ${offline ? "recovery" : "load"}`,
    () =>
      Effect.gen(function* () {
        const wellknown = yield* WellKnown.Service
        const kv = yield* KV.Service
        const requests = Array.from({ length: 2 }, () => ({
          started: Promise.withResolvers<void>(),
          release: Promise.withResolvers<void>(),
        }))
        let version = 0
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              async fetch(request) {
                if (new URL(request.url).pathname.startsWith("/earlier/")) {
                  version++
                  if (offline && version === 1) return new Response(null, { status: 404 })
                  return Response.json({ config: { model: "source/" + version } })
                }
                if (offline && version === 2) return new Response(null, { status: 404 })
                const load = requests[version - 1]
                load.started.resolve()
                await load.release.promise
                return Response.json({ config: { model: "end/model" } })
              },
            }),
          ),
          (server) =>
            Effect.promise(() => {
              requests.forEach((load) => load.release.resolve())
              return server.stop(true)
            }),
        )
        const origin = server.url.origin
        const earlier = origin + "/earlier"
        yield* kv.set("wellknown:sources", [earlier, origin])
        if (offline) yield* kv.set("wellknown:manifest:" + earlier, { config: { model: "source/0" } })
        const first = yield* wellknown.entries().pipe(Effect.forkScoped())
        yield* Effect.promise(() => requests[0].started.promise)
        if (offline) {
          const failure = yield* wellknown.entries().pipe(Effect.flip)
          expect(failure.message).toBe("Failed to load wellknown manifest from " + origin + "/.well-known/omnixa")
          expect(wellknown.snapshot()).toEqual([])
          expect(yield* kv.get("wellknown:manifest:" + earlier)).toEqual({ config: { model: "source/2" } })
          requests[0].release.resolve()
          yield* Fiber.join(first)
        } else {
          const second = yield* wellknown.entries().pipe(Effect.forkScoped())
          yield* Effect.promise(() => requests[1].started.promise)
          requests[0].release.resolve()
          const original = yield* Fiber.join(first)
          requests[1].release.resolve()
          expect(yield* Fiber.join(second)).toEqual(original)
          expect(wellknown.snapshot()).toEqual(original)
        }
        const snapshot = wellknown.snapshot()
        expect(snapshot).toHaveLength(2)
        expect(snapshot[0]?.manifest).toEqual({ config: { model: offline ? "source/2" : "source/1" } })
        for (const entry of snapshot)
          expect(yield* kv.get(`wellknown:manifest:${entry.origin}`)).toEqual(entry.manifest)
      }),
  )
}
