import { expect, test } from "bun:test"
import { PluginHostProtocol } from "../src/plugin-host-protocol"

const frame: PluginHostProtocol.Frame = {
  v: 1,
  instance: "instance",
  id: "c-1",
  type: "result",
  replyTo: "h-1",
  payload: { ok: true },
}
function raw(text: string) {
  const body = new TextEncoder().encode(text)
  const bytes = new Uint8Array(body.byteLength + 4)
  new DataView(bytes.buffer).setUint32(0, body.byteLength)
  bytes.set(body, 4)
  return bytes
}
function decode(bytes: Uint8Array) {
  const frames: PluginHostProtocol.Frame[] = []
  const decoder = new PluginHostProtocol.FrameDecoder()
  decoder.accept(bytes, (frame) => frames.push(frame))
  decoder.end()
  return frames
}

test("length framing accepts arbitrary fragmentation and several coalesced frames without retaining a queue", () => {
  const first = PluginHostProtocol.encodeFrame(frame)
  const second = PluginHostProtocol.encodeFrame({ ...frame, id: "c-2", payload: [null, 0, false, '中文\\"\n'] })
  const bytes = new Uint8Array(first.byteLength + second.byteLength)
  bytes.set(first)
  bytes.set(second, first.byteLength)
  const reader = new PluginHostProtocol.FrameDecoder()
  const received: PluginHostProtocol.Frame[] = []
  for (const byte of bytes) reader.accept(new Uint8Array([byte]), (frame) => received.push(frame))
  reader.end()
  expect(received).toEqual([frame, { ...frame, id: "c-2", payload: [null, 0, false, '中文\\"\n'] }])
})

test("zero, oversized, negotiated-oversized and truncated frames are rejected before a body can grow", () => {
  for (const length of [0, PluginHostProtocol.limits.frameBytes + 1, 0xffffffff]) {
    const prefix = new Uint8Array(4)
    new DataView(prefix.buffer).setUint32(0, length)
    const reader = new PluginHostProtocol.FrameDecoder()
    expect(() => reader.accept(prefix, () => {})).toThrow("frame_size")
    expect(() => reader.accept(new Uint8Array([1]), () => {})).toThrow("decoder_closed")
  }
  const small = new PluginHostProtocol.FrameDecoder(8)
  expect(() => small.accept(PluginHostProtocol.encodeFrame(frame), () => {})).toThrow("frame_size")
  for (const bytes of [new Uint8Array([0, 0]), raw(JSON.stringify(frame)).subarray(0, 8)]) {
    const reader = new PluginHostProtocol.FrameDecoder()
    reader.accept(bytes, () => {})
    expect(() => reader.end()).toThrow("truncated_frame")
  }
})

test("JSON decoding rejects duplicate decoded keys, prototype keys, non-finite tokens and malformed input", () => {
  const prefix = '{"v":1,"instance":"instance","id":"c-1","type":"result","replyTo":"h-1","payload":'
  for (const payload of [
    '{"a":1,"a":2}',
    '{"a":1,"\\u0061":2}',
    '{"__proto__":{}}',
    '{"constructor":1}',
    '{"a":{"prototype":1}}',
    "NaN",
    "Infinity",
    "-Infinity",
    "1e999",
    '{"x":01}',
    "[1,]",
    '{"x":1,}',
    '"unterminated',
    '"raw\nline"',
    '"\\q"',
    "true false",
  ])
    expect(() => decode(raw(prefix + payload + "}"))).toThrow()
  const invalid = raw(JSON.stringify(frame))
  invalid[4] = 0xff
  expect(() => decode(invalid)).toThrow("invalid_utf8")
})

test("depth, object width, array width and encoding size have fixed bounds", () => {
  for (const payload of [
    "[".repeat(33) + "0" + "]".repeat(33),
    JSON.stringify(Object.fromEntries(Array.from({ length: 1025 }, (_, index) => ["x" + index, index]))),
    JSON.stringify(Array.from({ length: 4097 }, () => 0)),
  ])
    expect(() => decode(raw(JSON.stringify(frame).replace('{"ok":true}', payload)))).toThrow()
  expect(() => PluginHostProtocol.encodeFrame({ ...frame, payload: "中".repeat(90000) })).toThrow("frame_size")
  expect(() => PluginHostProtocol.encodeFrame({ ...frame, payload: ["a".repeat(150000), "b".repeat(150000)] })).toThrow(
    "frame_size",
  )
})

test("outbound JSON rejects executable and lossy values instead of letting stringify coerce them", () => {
  const accessor = Object.defineProperty({}, "x", {
    enumerable: true,
    get() {
      throw new Error("getter_called")
    },
  })
  const cycle: Record<string, unknown> = {}
  cycle.self = cycle
  const hiddenHole = Object.assign(Array(1), { x: 1 })
  for (const payload of [
    undefined,
    NaN,
    Infinity,
    1n,
    new Date(),
    new Map(),
    new Set(),
    new Uint8Array([1]),
    { x: undefined },
    { x() {} },
    Array(1),
    hiddenHole,
    accessor,
    cycle,
    Object.create({ x: 1 }),
  ]) {
    expect(() => PluginHostProtocol.encodeFrame({ ...frame, payload } as PluginHostProtocol.Frame)).toThrow()
  }
  expect(() => PluginHostProtocol.encodeFrame({ ...frame, payload: accessor } as PluginHostProtocol.Frame)).not.toThrow(
    "getter_called",
  )
})

test("per-type envelopes require reply and inflight identity exactly where allowed", () => {
  for (const value of [
    { ...frame, type: "unknown" },
    { ...frame, type: ["result"] },
    { ...frame, v: 2 },
    { ...frame, extra: true },
    { ...frame, replyTo: undefined },
    { ...frame, type: "callback.result" },
    { ...frame, type: "callback.request", replyTo: undefined, payload: { callbackID: "cb", input: {} } },
    { ...frame, type: "heartbeat", replyTo: undefined, inflight: "forged", payload: {} },
    { ...frame, type: "error", payload: { type: "failure", message: "a".repeat(513) } },
  ])
    expect(() => decode(raw(JSON.stringify(value)))).toThrow()
  expect(
    decode(PluginHostProtocol.encodeFrame({ ...frame, type: "callback.result", inflight: "host-issued" })),
  ).toHaveLength(1)
  expect(
    decode(PluginHostProtocol.encodeFrame({ v: 1, instance: "i", id: "c-1", type: "ready", payload: {} })),
  ).toHaveLength(1)
})
