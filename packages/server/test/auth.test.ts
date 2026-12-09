import { expect, test } from "bun:test"
import { ServerAuth } from "@omnixa/server/auth"
import { Option, Redacted } from "effect"

test("accepts only the fixed omnixa username", () => {
  const config = { password: Option.some("secret"), username: "omnixa" }
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make("secret") }, config)).toBe(true)
  expect(ServerAuth.authorized({ username: "custom", password: Redacted.make("secret") }, config)).toBe(false)
})

test("rejects mismatched passwords across lengths, prefixes, and unicode encodings", () => {
  const config = { password: Option.some("s3cr€t-密码"), username: "omnixa" }
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make("s3cr€t-密码") }, config)).toBe(true)
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make("s3cr€t-密") }, config)).toBe(false)
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make("s3cr€t-密码!") }, config)).toBe(false)
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make("s3cr€t-密吗") }, config)).toBe(false)
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make("") }, config)).toBe(false)
  expect(
    ServerAuth.authorized(
      { username: "omnixa", password: Redacted.make("s3cr€t-密码") },
      { password: Option.none(), username: "omnixa" },
    ),
  ).toBe(false)
})

test("preserves strict JS string equality for unpaired UTF-16 surrogates", () => {
  const config = { password: Option.some("tok\uD800en"), username: "omnixa" }
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make("tok\uD800en") }, config)).toBe(true)
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make("tok\uD801en") }, config)).toBe(false)
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make("tok\uDC00en") }, config)).toBe(false)
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make("tok\uFFFDen") }, config)).toBe(false)
})

test("session tokens expire, resist tampering, and are revoked by changing the password", () => {
  const config = { password: Option.some("secret"), username: "omnixa" }
  const now = Date.now()
  const token = ServerAuth.issueSession(config, now)
  if (!token) throw new Error("Expected a session token")
  expect(ServerAuth.verifySession(token, config, now)).toBe(true)
  expect(ServerAuth.authorized({ username: "omnixa", password: Redacted.make(token) }, config)).toBe(true)
  expect(ServerAuth.verifySession(token, config, now + ServerAuth.SESSION_TTL_SECONDS * 1000)).toBe(false)
  expect(ServerAuth.verifySession(`${token}x`, config, now)).toBe(false)
  const parts = token.split(".")
  expect(ServerAuth.verifySession(`${Number(parts[0]) + 1}.${parts[1]}`, config, now)).toBe(false)
  expect(ServerAuth.verifySession(token, { ...config, password: Option.some("rotated") }, now)).toBe(false)
  expect(ServerAuth.issueSession({ ...config, password: Option.none() })).toBeUndefined()
})
