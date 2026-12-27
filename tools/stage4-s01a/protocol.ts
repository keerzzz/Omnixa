// Shared framing + strict JSON decoding for the S01-a isolation probe.
// This is a probe-only module: it is not wired into production code.

export const PROTOCOL_VERSION = 1
export const MAX_FRAME_BYTES = 256 * 1024
export const MAX_ID_LENGTH = 128
export const MAX_JSON_DEPTH = 32
export const MAX_OBJECT_KEYS = 1024
export const MAX_ARRAY_ITEMS = 4096

export class ProtocolViolation extends Error {
  code: string
  constructor(code: string, message: string) {
    super(`${code}: ${message}`)
    this.code = code
  }
}

export function encodeFrame(frame: unknown): Buffer {
  const json = JSON.stringify(frame)
  if (json === undefined) throw new Error("cannot encode undefined frame")
  const payload = Buffer.from(json, "utf8")
  if (payload.length > MAX_FRAME_BYTES) {
    throw new ProtocolViolation("frame_too_large", `encoded frame ${payload.length} > ${MAX_FRAME_BYTES}`)
  }
  const header = Buffer.alloc(4)
  header.writeUInt32BE(payload.length, 0)
  return Buffer.concat([header, payload])
}

export function encodeRawFrame(payloadText: string): Buffer {
  const payload = Buffer.from(payloadText, "utf8")
  const header = Buffer.alloc(4)
  header.writeUInt32BE(payload.length, 0)
  return Buffer.concat([header, payload])
}

export class FrameReader {
  private buf: Buffer = Buffer.alloc(0)
  private expected: number | null = null

  push(chunk: Buffer): void {
    if (chunk.length === 0) return
    this.buf = this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk])
  }

  // Returns null when more bytes are needed. Throws ProtocolViolation on an
  // oversized length prefix before buffering the body, or on malformed JSON.
  take(): { raw: Buffer; frame: unknown } | null {
    if (this.expected === null) {
      if (this.buf.length < 4) return null
      const len = this.buf.readUInt32BE(0)
      if (len > MAX_FRAME_BYTES) {
        throw new ProtocolViolation("frame_too_large", `declared length ${len} > ${MAX_FRAME_BYTES}`)
      }
      if (len === 0) throw new ProtocolViolation("empty_frame", "declared length 0")
      this.buf = this.buf.subarray(4)
      this.expected = len
    }
    if (this.buf.length < this.expected) return null
    const raw = this.buf.subarray(0, this.expected)
    this.buf = this.buf.subarray(this.expected)
    this.expected = null
    const frame = parseStrictJson(decodeUtf8(raw))
    return { raw, frame }
  }
}

export function decodeUtf8(raw: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(raw)
  } catch {
    throw new ProtocolViolation("invalid_utf8", "frame is not valid UTF-8")
  }
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"])

export function parseStrictJson(text: string): unknown {
  return new StrictJsonParser(text).parse()
}

class StrictJsonParser {
  private s: string
  private i = 0
  private depth = 0

  constructor(text: string) {
    this.s = text
  }

  parse(): unknown {
    this.ws()
    const value = this.value()
    this.ws()
    if (this.i !== this.s.length) {
      throw new ProtocolViolation("malformed_json", `trailing data at offset ${this.i}`)
    }
    return value
  }

  private ws(): void {
    while (this.i < this.s.length) {
      const c = this.s.charCodeAt(this.i)
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) {
        this.i++
        continue
      }
      break
    }
  }

  private value(): unknown {
    if (this.i >= this.s.length) throw new ProtocolViolation("malformed_json", "unexpected end of input")
    if (
      this.s.startsWith("NaN", this.i) ||
      this.s.startsWith("Infinity", this.i) ||
      this.s.startsWith("-Infinity", this.i)
    ) {
      throw new ProtocolViolation("non_finite_number", `non-finite token at offset ${this.i}`)
    }
    const c = this.s[this.i]
    if (c === "{") return this.object()
    if (c === "[") return this.array()
    if (c === '"') return this.string()
    if (c === "t") return this.literal("true", true)
    if (c === "f") return this.literal("false", false)
    if (c === "n") return this.literal("null", null)
    if (c === "-" || (c >= "0" && c <= "9")) return this.number()
    throw new ProtocolViolation("malformed_json", `unexpected character ${JSON.stringify(c)} at offset ${this.i}`)
  }

  private literal(word: string, value: unknown): unknown {
    if (this.s.slice(this.i, this.i + word.length) !== word) {
      throw new ProtocolViolation("malformed_json", `invalid literal at offset ${this.i}`)
    }
    this.i += word.length
    return value
  }

  private object(): Record<string, unknown> {
    this.depth++
    if (this.depth > MAX_JSON_DEPTH) throw new ProtocolViolation("json_too_deep", `depth > ${MAX_JSON_DEPTH}`)
    this.i++
    const obj: Record<string, unknown> = { __proto__: null }
    const keys = new Set<string>()
    this.ws()
    if (this.s[this.i] === "}") {
      this.i++
      this.depth--
      return obj
    }
    let count = 0
    for (;;) {
      this.ws()
      if (this.s[this.i] !== '"') {
        throw new ProtocolViolation("malformed_json", `expected object key at offset ${this.i}`)
      }
      const key = this.string()
      if (FORBIDDEN_KEYS.has(key)) throw new ProtocolViolation("forbidden_key", `forbidden key ${key}`)
      if (keys.has(key)) throw new ProtocolViolation("duplicate_key", `duplicate key ${key}`)
      keys.add(key)
      count++
      if (count > MAX_OBJECT_KEYS) throw new ProtocolViolation("json_too_wide", `object keys > ${MAX_OBJECT_KEYS}`)
      this.ws()
      if (this.s[this.i] !== ":") throw new ProtocolViolation("malformed_json", `expected ':' at offset ${this.i}`)
      this.i++
      obj[key] = this.value()
      this.ws()
      const c = this.s[this.i]
      if (c === ",") {
        this.i++
        continue
      }
      if (c === "}") {
        this.i++
        break
      }
      throw new ProtocolViolation("malformed_json", `expected ',' or '}' at offset ${this.i}`)
    }
    this.depth--
    return obj
  }

  private array(): unknown[] {
    this.depth++
    if (this.depth > MAX_JSON_DEPTH) throw new ProtocolViolation("json_too_deep", `depth > ${MAX_JSON_DEPTH}`)
    this.i++
    const arr: unknown[] = []
    this.ws()
    if (this.s[this.i] === "]") {
      this.i++
      this.depth--
      return arr
    }
    for (;;) {
      arr.push(this.value())
      if (arr.length > MAX_ARRAY_ITEMS) {
        throw new ProtocolViolation("json_too_wide", `array items > ${MAX_ARRAY_ITEMS}`)
      }
      this.ws()
      const c = this.s[this.i]
      if (c === ",") {
        this.i++
        continue
      }
      if (c === "]") {
        this.i++
        break
      }
      throw new ProtocolViolation("malformed_json", `expected ',' or ']' at offset ${this.i}`)
    }
    this.depth--
    return arr
  }

  private string(): string {
    if (this.s[this.i] !== '"') throw new ProtocolViolation("malformed_json", `expected string at offset ${this.i}`)
    this.i++
    let out = ""
    for (;;) {
      if (this.i >= this.s.length) throw new ProtocolViolation("malformed_json", "unterminated string")
      const c = this.s[this.i]
      const code = this.s.charCodeAt(this.i)
      if (code < 0x20) throw new ProtocolViolation("malformed_json", `unescaped control character at offset ${this.i}`)
      if (c === '"') {
        this.i++
        return out
      }
      if (c === "\\") {
        this.i++
        if (this.i >= this.s.length) throw new ProtocolViolation("malformed_json", "unterminated escape")
        const e = this.s[this.i++]
        if (e === '"') out += '"'
        else if (e === "\\") out += "\\"
        else if (e === "/") out += "/"
        else if (e === "b") out += "\b"
        else if (e === "f") out += "\f"
        else if (e === "n") out += "\n"
        else if (e === "r") out += "\r"
        else if (e === "t") out += "\t"
        else if (e === "u") {
          const hex = this.s.slice(this.i, this.i + 4)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new ProtocolViolation("malformed_json", "invalid \\u escape")
          this.i += 4
          out += String.fromCharCode(parseInt(hex, 16))
        } else {
          throw new ProtocolViolation("malformed_json", `invalid escape \\${e}`)
        }
        continue
      }
      out += c
      this.i++
    }
  }

  private number(): number {
    const rest = this.s.slice(this.i)
    const m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(rest)
    if (!m) throw new ProtocolViolation("malformed_json", `invalid number at offset ${this.i}`)
    const token = m[0]
    this.i += token.length
    const n = Number(token)
    if (!Number.isFinite(n)) throw new ProtocolViolation("non_finite_number", `non-finite number ${token}`)
    return n
  }
}

export function isPlainFrame(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function recordOrEmpty(value: unknown): Record<string, unknown> {
  return isPlainFrame(value) ? value : {}
}

export function stringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : ""
}

export function requireString(frame: Record<string, unknown>, key: string, maxLen = MAX_ID_LENGTH): string {
  const v = frame[key]
  if (typeof v !== "string" || v.length === 0 || v.length > maxLen) {
    throw new ProtocolViolation("invalid_field", `${key} must be a non-empty string <= ${maxLen}`)
  }
  return v
}
