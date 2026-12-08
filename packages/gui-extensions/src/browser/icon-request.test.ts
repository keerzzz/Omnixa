import { afterEach, expect, jest, spyOn, test } from "bun:test"
import { EventEmitter } from "node:events"
import { MAX_ICON_BYTES, readIconRequest, type IconRequest, type IconResponse } from "./icon-request"

const proxy = {
  host: "127.0.0.1",
  port: 8899,
  credentials: { username: "omnixa", password: "secret" },
}

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

function createFakeRequest() {
  const emitter = new EventEmitter()
  let aborts = 0
  let ended = 0
  const request: IconRequest = {
    on(event: string, listener: (...args: never[]) => void) {
      emitter.on(event, listener)
      return request
    },
    abort() {
      aborts += 1
    },
    end() {
      ended += 1
    },
  }
  return {
    request,
    emitter,
    aborts: () => aborts,
    ended: () => ended,
  }
}

function createFakeResponse(statusCode: number, headers: Record<string, string | string[] | undefined>) {
  const emitter = new EventEmitter()
  const response: IconResponse = {
    statusCode,
    headers,
    on(event: string, listener: (...args: never[]) => void) {
      emitter.on(event, listener)
      return response
    },
  }
  return { response, emitter }
}

test("accepts streamed image chunks up to the exact 256 KiB limit", async () => {
  const fake = createFakeRequest()
  const pending = readIconRequest(() => fake.request, proxy)
  expect(fake.ended()).toBe(1)

  const res = createFakeResponse(200, { "content-type": "Image/PNG; charset=utf-8" })
  fake.emitter.emit("response", res.response)

  const chunkCount = 256
  const chunkSize = MAX_ICON_BYTES / chunkCount
  for (let i = 0; i < chunkCount; i++) res.emitter.emit("data", Buffer.alloc(chunkSize, i % 251))
  res.emitter.emit("end")

  const result = await pending
  expect(result?.mime).toBe("image/png")
  expect(result?.data.byteLength).toBe(MAX_ICON_BYTES)
  expect(fake.aborts()).toBe(0)
})

test("aborts once and does not concatenate buffers on trailing end after exceeding 256 KiB", async () => {
  const concatSpy = spyOn(Buffer, "concat")
  const fake = createFakeRequest()
  const pending = readIconRequest(() => fake.request, proxy)

  const res = createFakeResponse(200, { "content-type": ["image/svg+xml"] })
  fake.emitter.emit("response", res.response)
  res.emitter.emit("data", Buffer.alloc(MAX_ICON_BYTES, 1))
  res.emitter.emit("data", Buffer.alloc(1, 2))
  // Trailing data/end/error events after abort must not trigger Buffer.concat or duplicate aborts.
  res.emitter.emit("data", Buffer.alloc(1024, 3))
  res.emitter.emit("end")
  res.emitter.emit("error")

  expect(await pending).toBeUndefined()
  expect(fake.aborts()).toBe(1)
  expect(concatSpy).toHaveBeenCalledTimes(0)
})

test("does not concatenate buffers when end arrives after a response error or timeout", async () => {
  const concatSpy = spyOn(Buffer, "concat")

  const errored = createFakeRequest()
  const errorPending = readIconRequest(() => errored.request, proxy)
  const errorRes = createFakeResponse(200, { "content-type": "image/png" })
  errored.emitter.emit("response", errorRes.response)
  errorRes.emitter.emit("data", Buffer.from([1]))
  errorRes.emitter.emit("error")
  expect(await errorPending).toBeUndefined()
  errorRes.emitter.emit("end")
  expect(errored.aborts()).toBe(1)
  expect(concatSpy).toHaveBeenCalledTimes(0)

  jest.useFakeTimers()
  const timedOut = createFakeRequest()
  const timeoutPending = readIconRequest(() => timedOut.request, proxy)
  const timeoutRes = createFakeResponse(200, { "content-type": "image/png" })
  timedOut.emitter.emit("response", timeoutRes.response)
  timeoutRes.emitter.emit("data", Buffer.from([1]))
  jest.advanceTimersByTime(5_000)
  expect(await timeoutPending).toBeUndefined()
  timeoutRes.emitter.emit("end")
  expect(timedOut.aborts()).toBe(1)
  expect(concatSpy).toHaveBeenCalledTimes(0)
})

test("rejects non-200 status codes, non-image content types, and late responses after timeout", async () => {
  const wrongStatus = createFakeRequest()
  const statusPending = readIconRequest(() => wrongStatus.request, proxy)
  wrongStatus.emitter.emit("response", createFakeResponse(404, { "content-type": "image/png" }).response)
  expect(await statusPending).toBeUndefined()
  expect(wrongStatus.aborts()).toBe(1)

  const wrongMime = createFakeRequest()
  const mimePending = readIconRequest(() => wrongMime.request, proxy)
  wrongMime.emitter.emit("response", createFakeResponse(200, { "content-type": "text/html" }).response)
  expect(await mimePending).toBeUndefined()
  expect(wrongMime.aborts()).toBe(1)

  jest.useFakeTimers()
  const timedOut = createFakeRequest()
  const timeoutPending = readIconRequest(() => timedOut.request, proxy)
  jest.advanceTimersByTime(5_000)
  expect(await timeoutPending).toBeUndefined()
  expect(timedOut.aborts()).toBe(1)
  const late = createFakeResponse(200, { "content-type": "image/png" })
  timedOut.emitter.emit("response", late.response)
  late.emitter.emit("data", Buffer.alloc(16, 1))
  late.emitter.emit("end")
  expect(timedOut.aborts()).toBe(1)
})

test("turns synchronous request factory errors into rejections so candidate fallback continues", async () => {
  const second = createFakeRequest()
  const candidates = [
    () => {
      throw new Error("invalid url")
    },
    () => second.request,
  ]

  let result: { mime: string; data: Buffer } | undefined
  for (const factory of candidates) {
    if (result) break
    const attempt = readIconRequest(factory, proxy).catch(() => undefined)
    if (factory === candidates[1]) {
      const res = createFakeResponse(200, { "content-type": "image/png" })
      second.emitter.emit("response", res.response)
      res.emitter.emit("data", Buffer.from([9, 8, 7]))
      res.emitter.emit("end")
    }
    result = await attempt
  }

  expect(result?.mime).toBe("image/png")
  expect(result?.data).toEqual(Buffer.from([9, 8, 7]))
})

test("provides proxy credentials only for the matching proxy host and port", async () => {
  const fake = createFakeRequest()
  const pending = readIconRequest(() => fake.request, proxy)
  const calls: Array<readonly [string | undefined, string | undefined]> = []

  fake.emitter.emit("login", { isProxy: true, host: "127.0.0.1", port: 8899 }, (u?: string, p?: string) =>
    calls.push([u, p]),
  )
  fake.emitter.emit("login", { isProxy: false, host: "127.0.0.1", port: 8899 }, (u?: string, p?: string) =>
    calls.push([u, p]),
  )
  fake.emitter.emit("login", { isProxy: true, host: "127.0.0.2", port: 8899 }, (u?: string, p?: string) =>
    calls.push([u, p]),
  )
  fake.emitter.emit("error")

  expect(await pending).toBeUndefined()
  expect(calls).toEqual([
    ["omnixa", "secret"],
    [undefined, undefined],
    [undefined, undefined],
  ])
})
