import { expect, test } from "bun:test"
import { Cause, Effect, Latch, Logger, Queue, Schema } from "effect"
import type { Scope } from "effect/Scope"
import { SimulationControlServer } from "../src/control-server"
import { availableEndpoint, connect } from "./fixture/websocket"

const Request = Schema.Struct({ id: Schema.optional(Schema.Number) })

test("awaits accepted socket cleanup before the server scope closes", async () => {
  const endpoint = await availableEndpoint()
  let cleaned = false

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        yield* SimulationControlServer.start({
          endpoint,
          label: "control server test",
          data: () => ({}),
          decode: Schema.decodeUnknownEffect(Schema.fromJsonString(Request)),
          handle: () => Effect.succeed({ ok: true }),
          close: () =>
            Effect.promise(async () => {
              await Bun.sleep(25)
              cleaned = true
            }),
        })
        yield* connect(endpoint)
      }),
    ),
  )

  expect(cleaned).toBe(true)
  const url = new URL(endpoint)
  const rebound = Bun.serve({ hostname: url.hostname, port: Number(url.port), fetch: () => new Response() })
  await rebound.stop(true)
})

test("continues serving after a response targets a closed socket", async () => {
  const endpoint = await availableEndpoint()

  await expectRequestFailure(
    "Simulation control socket is not open",
    Effect.gen(function* () {
      const handling = yield* Latch.make()
      const disconnected = yield* Latch.make()

      yield* SimulationControlServer.start({
        endpoint,
        label: "control server test",
        data: () => ({}),
        decode: Schema.decodeUnknownEffect(Schema.fromJsonString(Request)),
        handle: () =>
          Effect.gen(function* () {
            yield* handling.open
            yield* disconnected.await

            return { ok: true }
          }),
        close: () => Effect.asVoid(disconnected.open),
      })
      const closed = yield* connect(endpoint)
      closed.send(JSON.stringify({ id: 1 }))
      yield* handling.await
      closed.close()

      const socket = yield* connect(endpoint)
      const messages = yield* Queue.unbounded<unknown>()
      socket.addEventListener("message", (event) => Queue.offerUnsafe(messages, JSON.parse(String(event.data))))
      socket.send(JSON.stringify({ id: 2 }))
      expect(yield* Queue.take(messages)).toMatchObject({ id: 2, result: { ok: true } })
    }),
  )
})

test("disconnects and cleans up when an outbound message exceeds the queue bound", async () => {
  const endpoint = await availableEndpoint()
  let cleaned = false
  let delivered = false

  await expectRequestFailure(
    "Simulation outbound queue exceeds 67108864 bytes",
    Effect.gen(function* () {
      yield* SimulationControlServer.start({
        endpoint,
        label: "control server test",
        data: () => ({}),
        decode: Schema.decodeUnknownEffect(Schema.fromJsonString(Request)),
        handle: (socket) =>
          Effect.gen(function* () {
            yield* socket.send("x".repeat(64 * 1024 * 1024 + 1))
            delivered = true
            return { ok: true }
          }),
        close: () => Effect.sync(() => void (cleaned = true)),
      })
      const socket = yield* connect(endpoint)
      const closed = yield* Queue.unbounded<void>()
      const messages: string[] = []
      socket.addEventListener("close", () => Queue.offerUnsafe(closed, undefined))
      socket.addEventListener("message", (event) => messages.push(String(event.data)))
      socket.send(JSON.stringify({ id: 1 }))
      yield* Queue.take(closed).pipe(Effect.timeout("5 seconds"))

      expect(cleaned).toBe(true)
      expect(delivered).toBe(false)
      expect(messages).toEqual([])
    }),
  )
})

async function expectRequestFailure<E>(reason: string, program: Effect.Effect<void, E, Scope>) {
  const logs: unknown[] = []
  const logger = Logger.make((entry) => logs.push([entry.logLevel, entry.message, String(Cause.squash(entry.cause))]))

  await Effect.runPromise(Effect.scoped(program).pipe(Effect.provideService(Logger.CurrentLoggers, new Set([logger]))))
  expect(logs).toEqual([["Warn", ["control server test: request failed"], `Error: ${reason}`]])
}
