import { expect, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import { Effect, FileSystem } from "effect"
import { Global } from "@omnixa/util/global"
import { createEventStream, createFetch } from "./fixture/tui-client"
import { tmpdir } from "./fixture/fixture"

test.each([undefined, "initial-secret"])(
  "TUI keeps capability and endpoint auth across SSE reconnect (%s)",
  async (password) => {
    await using state = await tmpdir()
    const setup = await createTestRenderer({ width: 80, height: 24, useThread: false, kittyKeyboard: true })
    setup.renderer.start()
    const ready = Promise.withResolvers<void>()
    const reconnected = Promise.withResolvers<void>()
    const events = [createEventStream(), createEventStream()]
    const headers: { index: number; capability: string | null; auth: string | null }[] = []
    const servers = events.map((stream, index) => {
      const calls = createFetch((url, request) => {
        headers.push({
          index,
          capability: request.headers.get("x-omnixa-capabilities"),
          auth: request.headers.get("authorization"),
        })
        if (index === 1 && url.pathname === "/api/event") reconnected.resolve()
        return undefined
      }, stream)
      return Bun.serve({ port: 0, idleTimeout: 0, fetch: (request) => calls.fetch(request) })
    })
    const { run } = await import("../src/app")
    const task = Effect.runPromise(
      run({
        app: { name: "test", version: "test", channel: "test" },
        server: {
          endpoint: {
            url: servers[0].url.toString(),
            auth: password ? { type: "basic", username: "omnixa", password } : undefined,
          },
          service: {
            reconnect: async () => ({
              url: servers[1].url.toString(),
              auth: { type: "basic", username: "omnixa", password: "replacement-secret" },
            }),
            restart: async () => {},
          },
        },
        config: { get: async () => ({ animations: false }), update: async () => ({}) },
        packages: { prepare: async () => ({ directory: "" }) },
        terminalHandoff: async () => ({ renderer: setup.renderer, mode: "dark", complete: () => ready.resolve() }),
        args: {},
        log: () => {},
      }).pipe(Effect.provide(Global.layerWith({ state: state.path })), Effect.provide(FileSystem.layerNoop({}))),
    )
    try {
      await ready.promise
      await setup.waitForFrame((frame) => frame.includes("commands"))
      events[0].disconnect()
      await reconnected.promise
      expect(headers.filter((item) => item.index === 0).length).toBeGreaterThan(0)
      expect(headers.filter((item) => item.index === 1).length).toBeGreaterThan(0)
      expect(headers.every((item) => item.capability === "product-mode-custom-v1")).toBe(true)
      expect(
        headers
          .filter((item) => item.index === 0)
          .every((item) => item.auth === (password ? `Basic ${btoa(`omnixa:${password}`)}` : null)),
      ).toBe(true)
      expect(
        headers
          .filter((item) => item.index === 1)
          .every((item) => item.auth === `Basic ${btoa("omnixa:replacement-secret")}`),
      ).toBe(true)
    } finally {
      setup.renderer.destroy()
      await task
      await Promise.all(servers.map((server) => server.stop(true)))
    }
  },
)
