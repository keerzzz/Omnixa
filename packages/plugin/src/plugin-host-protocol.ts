export * as PluginHostProtocol from "./plugin-host-protocol"

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type JsonObject = { [key: string]: Json }
export const protocol = "omnixa.plugin-host/1"
export const limits = { frameBytes: 256 * 1024, depth: 32, keys: 1024, items: 4096, id: 128 } as const

export interface Hello {
  protocol: typeof protocol
  packageID: string
  serverID: string
  digest: string
  activationGeneration: string
  location: { directory: string; workspaceID?: string }
  capabilities: string[]
  limits: { frameBytes: number; inflight: number; requestsPerSecond: number; heartbeatIntervalMs: number }
  paths: { proxySocket: string | null; temporaryDirectory: string; dataDirectory: string | null }
}

export interface Registration {
  contributionID: string
  kind: string
  definition: JsonObject
  callbackIDs: string[]
}
export interface HostRequest {
  service: string
  method: string
  input: Json
}
export interface Failure {
  type: string
  message: string
  data?: Json
}
interface Envelope {
  v: 1
  instance: string
  id: string
  replyTo?: string
  inflight?: string
}
export type Frame = Envelope &
  (
    | { type: "hello" | "hello.ack"; payload: Hello }
    | { type: "contribution.register"; payload: Registration }
    | { type: "contribution.withdraw"; payload: { contributionID: string } }
    | { type: "contribution.invoke"; payload: { contributionID: string; operation: string; input: Json } }
    | { type: "callback.request"; payload: { callbackID: string; input: Json } }
    | { type: "host.request"; payload: HostRequest }
    | { type: "result" | "callback.result"; payload: Json }
    | { type: "error" | "callback.error"; payload: Failure }
    | { type: "heartbeat" | "ready"; payload: JsonObject }
    | { type: "cancel"; payload: { requestID: string } }
    | { type: "dispose"; payload: { reason: string; deadline: number } }
  )

export class ProtocolViolation extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = "ProtocolViolation"
  }
}

/** Reject invalid lengths before allocating or retaining the frame body. No queue spans frames. */
export class FrameDecoder {
  private readonly header = new Uint8Array(4)
  private headerUsed = 0
  private body: Uint8Array | undefined
  private bodyUsed = 0
  private failed = false

  constructor(private readonly maximum: number = limits.frameBytes) {
    if (!Number.isSafeInteger(maximum) || maximum <= 0 || maximum > limits.frameBytes)
      throw new ProtocolViolation("frame_size")
  }

  accept(chunk: Uint8Array, receive: (frame: Frame) => void) {
    if (this.failed) throw new ProtocolViolation("decoder_closed")
    try {
      let offset = 0
      while (offset < chunk.byteLength) {
        if (!this.body) {
          const count = Math.min(4 - this.headerUsed, chunk.byteLength - offset)
          this.header.set(chunk.subarray(offset, offset + count), this.headerUsed)
          this.headerUsed += count
          offset += count
          if (this.headerUsed !== 4) continue
          const length = new DataView(this.header.buffer).getUint32(0)
          if (length === 0 || length > this.maximum) throw new ProtocolViolation("frame_size")
          this.body = new Uint8Array(length)
        }
        const count = Math.min(this.body.byteLength - this.bodyUsed, chunk.byteLength - offset)
        this.body.set(chunk.subarray(offset, offset + count), this.bodyUsed)
        this.bodyUsed += count
        offset += count
        if (this.bodyUsed !== this.body.byteLength) continue
        const value = decodeJson(this.body)
        this.headerUsed = 0
        this.bodyUsed = 0
        this.body = undefined
        assertFrame(value)
        receive(value)
      }
    } catch (error) {
      this.failed = true
      this.body = undefined
      throw error
    }
  }

  end() {
    this.failed = true
    if (this.headerUsed !== 0 || this.body) {
      this.body = undefined
      throw new ProtocolViolation("truncated_frame")
    }
  }
}

export function encodeFrame(frame: Frame): Uint8Array {
  assertJson(frame)
  assertFrame(frame)
  const bytes = new TextEncoder().encode(JSON.stringify(frame))
  if (bytes.byteLength === 0 || bytes.byteLength > limits.frameBytes) throw new ProtocolViolation("frame_size")
  const result = new Uint8Array(bytes.byteLength + 4)
  new DataView(result.buffer).setUint32(0, bytes.byteLength)
  result.set(bytes, 4)
  return result
}

/** JSON.stringify alone accepts class instances, getters, sparse arrays and non-finite values. */
export function assertJson(value: unknown): asserts value is Json {
  let size = 0
  const charge = (count: number) => {
    if ((size += count) > limits.frameBytes) throw new ProtocolViolation("frame_size")
  }
  const visit = (entry: unknown, depth: number) => {
    if (typeof entry === "string") {
      if (entry.length > limits.frameBytes) throw new ProtocolViolation("frame_size")
      charge(new TextEncoder().encode(JSON.stringify(entry)).byteLength)
      return
    }
    if (entry === null || typeof entry === "boolean" || (typeof entry === "number" && Number.isFinite(entry))) {
      charge(String(entry).length)
      return
    }
    if (typeof entry !== "object" || depth >= limits.depth) throw new ProtocolViolation("invalid_json")
    const array = Array.isArray(entry)
    if (array && entry.length > limits.items) throw new ProtocolViolation("json_width")
    if (array && Object.getPrototypeOf(entry) !== Array.prototype) throw new ProtocolViolation("invalid_json")
    if (!array && Object.getPrototypeOf(entry) !== Object.prototype && Object.getPrototypeOf(entry) !== null)
      throw new ProtocolViolation("invalid_json")
    // oxlint-disable-next-line no-restricted-globals -- JSON validation must inspect own keys including symbols so symbol properties are rejected.
    const keys = Reflect.ownKeys(entry)
    if ((array && keys.length !== entry.length + 1) || (!array && keys.length > limits.keys))
      throw new ProtocolViolation("json_width")
    charge(2 + Math.max(0, keys.length - (array ? 2 : 1)))
    for (const key of keys) {
      if (array && key === "length") continue
      if (typeof key !== "string" || forbidden(key)) throw new ProtocolViolation("forbidden_key")
      if (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= entry.length))
        throw new ProtocolViolation("invalid_json")
      if (!array) {
        visit(key, depth + 1)
        charge(1)
      }
      const field = Object.getOwnPropertyDescriptor(entry, key)
      if (!field || !("value" in field) || !field.enumerable) throw new ProtocolViolation("invalid_json")
      visit(field.value, depth + 1)
    }
  }
  visit(value, 0)
}

function forbidden(key: string) {
  return key === "__proto__" || key === "constructor" || key === "prototype"
}
function object(value: Json): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ProtocolViolation("invalid_field")
  return value
}
function fields(value: JsonObject, required: string[], optional: string[] = []) {
  if (
    required.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))
  )
    throw new ProtocolViolation("invalid_field")
}
function string(value: Json | undefined, max: number = limits.id) {
  if (typeof value !== "string" || value.length === 0 || value.length > max || /[\u0000-\u001f\u007f]/.test(value))
    throw new ProtocolViolation("invalid_field")
  return value
}
function positive(value: Json | undefined, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0 || value > max)
    throw new ProtocolViolation("invalid_field")
}
function strings(value: Json | undefined, max: number = limits.keys) {
  if (!Array.isArray(value) || value.length > max || new Set(value).size !== value.length)
    throw new ProtocolViolation("invalid_field")
  value.forEach((entry) => string(entry))
}
function hello(value: Json) {
  const data = object(value)
  fields(data, [
    "protocol",
    "packageID",
    "serverID",
    "digest",
    "activationGeneration",
    "location",
    "capabilities",
    "limits",
    "paths",
  ])
  if (data.protocol !== protocol || !/^[a-f0-9]{64}$/.test(string(data.digest)))
    throw new ProtocolViolation("invalid_hello")
  for (const key of ["packageID", "serverID", "activationGeneration"]) string(data[key])
  const location = object(data.location)
  fields(location, ["directory"], ["workspaceID"])
  string(location.directory, 4096)
  if (location.workspaceID !== undefined) string(location.workspaceID)
  strings(data.capabilities, 128)
  const bounds = object(data.limits)
  fields(bounds, ["frameBytes", "inflight", "requestsPerSecond", "heartbeatIntervalMs"])
  positive(bounds.frameBytes, limits.frameBytes)
  positive(bounds.inflight, 8)
  positive(bounds.requestsPerSecond, 30)
  positive(bounds.heartbeatIntervalMs, 5000)
  const paths = object(data.paths)
  fields(paths, ["proxySocket", "temporaryDirectory", "dataDirectory"])
  string(paths.temporaryDirectory, 4096)
  for (const key of ["proxySocket", "dataDirectory"]) if (paths[key] !== null) string(paths[key], 4096)
}
function failure(value: Json) {
  const data = object(value)
  fields(data, ["type", "message"], ["data"])
  string(data.type)
  string(data.message, 512)
}

function assertFrame(value: Json): asserts value is Json & Frame {
  const data = object(value)
  fields(data, ["v", "type", "instance", "id", "payload"], ["replyTo", "inflight"])
  if (data.v !== 1) throw new ProtocolViolation("protocol_version")
  string(data.instance)
  string(data.id)
  if (data.inflight !== undefined) string(data.inflight)
  if (data.replyTo !== undefined) string(data.replyTo)
  const type = string(data.type)
  const responses = ["hello.ack", "result", "error", "callback.result", "callback.error"]
  if (responses.includes(type) !== (data.replyTo !== undefined)) throw new ProtocolViolation("invalid_reply")
  const requiredInflight = ["callback.request", "callback.result", "callback.error", "contribution.invoke", "cancel"]
  if (requiredInflight.includes(type) && data.inflight === undefined) throw new ProtocolViolation("missing_inflight")
  if (![...requiredInflight, "host.request", "result", "error"].includes(type) && data.inflight !== undefined)
    throw new ProtocolViolation("unexpected_inflight")
  if (data.type === "hello" || data.type === "hello.ack") hello(data.payload)
  else if (data.type === "result" || data.type === "callback.result") {
    /* Finite JSON was checked at the boundary. */
  } else if (data.type === "error" || data.type === "callback.error") failure(data.payload)
  else {
    const payload = object(data.payload)
    if (data.type === "contribution.register") {
      fields(payload, ["contributionID", "kind", "definition", "callbackIDs"])
      string(payload.contributionID)
      string(payload.kind)
      object(payload.definition)
      strings(payload.callbackIDs)
    } else if (data.type === "contribution.withdraw") {
      fields(payload, ["contributionID"])
      string(payload.contributionID)
    } else if (data.type === "contribution.invoke") {
      fields(payload, ["contributionID", "operation", "input"])
      string(payload.contributionID)
      string(payload.operation)
    } else if (data.type === "callback.request") {
      fields(payload, ["callbackID", "input"])
      string(payload.callbackID)
    } else if (data.type === "host.request") {
      fields(payload, ["service", "method", "input"])
      string(payload.service)
      string(payload.method)
    } else if (data.type === "heartbeat" || data.type === "ready") fields(payload, [])
    else if (data.type === "cancel") {
      fields(payload, ["requestID"])
      string(payload.requestID)
    } else if (data.type === "dispose") {
      fields(payload, ["reason", "deadline"])
      string(payload.reason)
      positive(payload.deadline)
    } else throw new ProtocolViolation("unknown_frame")
  }
}

function decodeJson(bytes: Uint8Array): Json {
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    throw new ProtocolViolation("invalid_utf8")
  }
  let cursor = 0
  const whitespace = () => {
    while ([" ", "\t", "\r", "\n"].includes(text[cursor])) cursor++
  }
  const quoted = () => {
    const start = cursor++
    while (cursor < text.length) {
      const char = text[cursor++]
      if (char === '"') {
        try {
          // The scanner delimits a single quoted token; JSON.parse validates its escapes.
          const token: string = JSON.parse(text.slice(start, cursor))
          return token
        } catch {
          throw new ProtocolViolation("invalid_json")
        }
      }
      if (char === "\\") cursor++
    }
    throw new ProtocolViolation("invalid_json")
  }
  const read = (depth: number): Json => {
    whitespace()
    const char = text[cursor]
    if (char === '"') return quoted()
    if (char === "{" || char === "[") {
      if (depth >= limits.depth) throw new ProtocolViolation("json_depth")
      const result: Json[] | JsonObject = char === "[" ? [] : {}
      const array = Array.isArray(result)
      cursor++
      whitespace()
      if (text[cursor] === (array ? "]" : "}")) {
        cursor++
        return result
      }
      let count = 0
      for (;;) {
        whitespace()
        if (array) result.push(read(depth + 1))
        if (!array) {
          if (text[cursor] !== '"') throw new ProtocolViolation("invalid_json")
          const key = quoted()
          if (forbidden(key) || Object.hasOwn(result, key)) throw new ProtocolViolation("duplicate_or_forbidden_key")
          whitespace()
          if (text[cursor++] !== ":") throw new ProtocolViolation("invalid_json")
          result[key] = read(depth + 1)
        }
        if (++count > (array ? limits.items : limits.keys)) throw new ProtocolViolation("json_width")
        whitespace()
        const separator = text[cursor++]
        if (separator === (array ? "]" : "}")) return result
        if (separator !== ",") throw new ProtocolViolation("invalid_json")
      }
    }
    for (const [word, value] of [
      ["null", null],
      ["true", true],
      ["false", false],
    ] as const)
      if (text.startsWith(word, cursor)) {
        cursor += word.length
        return value
      }
    const token = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(text.slice(cursor))?.[0]
    if (!token || !Number.isFinite(Number(token))) throw new ProtocolViolation("invalid_json")
    cursor += token.length
    return Number(token)
  }
  const value = read(0)
  whitespace()
  if (cursor !== text.length) throw new ProtocolViolation("invalid_json")
  return value
}
