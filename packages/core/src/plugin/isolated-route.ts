export * as IsolatedRoute from "./isolated-route.js"

import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { Credential } from "@omnixa/schema/credential"
import type { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { Schema } from "effect"
import { makeParser } from "effect/encoding/Sse"
import type { IsolatedContributions } from "./isolated-contributions.js"
import { IsolatedSession } from "./isolated-session.js"

type Identity = { packageID: string; serverID: string; digest: string; directory: string }
const networkMethods = ["connection.models", "connection.balance", "connection.renew", "connection.test"] as const
export type NetworkMethod = (typeof networkMethods)[number]
export interface Management {
  readonly rpcID: string
  readonly operations: readonly { readonly method: string; readonly allow: readonly string[] }[]
}
interface Input {
  readonly management?: Management
  /** A host-approved, exact loopback origin. There is no path, URL or header field in the child API. */
  readonly origin: string
  readonly identity: Identity
  readonly providerID: string
  readonly integrationID: string
  /** Host-only signing at the final destination. Never pass either the signer or its output over stdio. */
  readonly sign?: (request: {
    connectionID: string
    url: string
    method: string
    body?: Uint8Array
  }) => string | Promise<string>
}

/** A fresh key per activation. This proves request binding to a synthetic peer, not account ownership. */
export function loopbackProof(): NonNullable<Input["sign"]> {
  const key = generateKeyPairSync("ed25519")
  const publicKey = key.publicKey.export({ type: "spki", format: "der" }).toString("base64url")
  return (request) => {
    const nonce = randomUUID()
    const digest = createHash("sha256")
      .update(request.body ?? "")
      .digest("hex")
    const data = JSON.stringify(["omnixa.loopback/1", nonce, request.method, request.url, digest])
    const signature = sign(null, Buffer.from(data), key.privateKey).toString("base64url")
    return `Omnixa-Loopback ${publicKey}.${nonce}.${signature}`
  }
}

const unavailable = () => new IsolatedSession.Unavailable("route_unavailable")
const maxFrame = 256 * 1024
const maxStream = 8 * 1024 * 1024
const price = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
const billing = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("free") }),
  Schema.Struct({ kind: Schema.Literal("credits"), rate: price, discountedRate: Schema.optionalKey(price) }),
])
const quote = Schema.Union([billing, Schema.Struct({ kind: Schema.Literal("unknown") })])
const model = Schema.Struct({
  id: Schema.NonEmptyString.check(Schema.isMaxLength(128)),
  context: Schema.Int.check(Schema.isGreaterThan(0)),
  output: Schema.Int.check(Schema.isGreaterThan(0)),
  billing: quote,
})
const catalog = Schema.Struct({ models: Schema.Array(model).check(Schema.isMaxLength(256)) })
const balance = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("known"), remaining: price }),
  Schema.Struct({ kind: Schema.Literal("unknown") }),
])
const renewed = Schema.Struct({ status: Schema.Literals(["renewed", "login_required", "failed"]) })
const usage = Schema.Struct({ prompt_tokens: Schema.Natural, completion_tokens: Schema.Natural })
const reply = Schema.Struct({ usage: Schema.optionalKey(usage), choices: Schema.NonEmptyArray(Schema.Unknown) })
const chatRequest = Schema.Struct({ model: model.fields.id, stream: Schema.Literal(true) })
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))
const strict = { onExcessProperty: "error" } as const

const accountID = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,128}$/))
const renew = Schema.decodeUnknownOption(
  Schema.Struct({
    ids: Schema.NonEmptyArray(accountID).check(Schema.isMaxLength(8)),
  }),
  strict,
)
const confirm = Schema.decodeUnknownOption(
  Schema.Struct({
    id: accountID,
    model: model.fields.id,
    expectedBilling: billing,
    confirmed: Schema.Literal(true),
  }),
  strict,
)

/** The RPC origin belongs to the host scope. No field from the child selects a purpose or subject. */
export function matches(
  policy: Management | undefined,
  method: string,
  value: PluginHostProtocol.JsonObject,
  context: IsolatedSession.Context,
  account: string,
): method is NetworkMethod {
  const origin = context.origin
  if (
    !policy?.rpcID ||
    !context.inflight ||
    origin.rpcID !== policy.rpcID ||
    typeof origin.method !== "string" ||
    !context.permissions.includes("server.integration") ||
    !context.permissions.includes("server.network.loopback")
  )
    return false
  const rules = policy.operations.filter((item) => item.method === origin.method)
  if (rules.length !== 1) return false
  const permitted = rules[0].allow.filter((action) => networkMethods.some((known) => action === known))
  if (permitted.length !== 1 || permitted[0] !== method) return false
  if (method === "connection.renew") {
    const input = renew(origin.input)
    return (
      input._tag === "Some" &&
      new Set(input.value.ids).size === input.value.ids.length &&
      input.value.ids.includes(account)
    )
  }
  if (method !== "connection.test") return isDeepStrictEqual(origin.input, { id: account })
  const input = confirm(origin.input)
  return (
    input._tag === "Some" &&
    input.value.id === account &&
    input.value.model === value.model &&
    isDeepStrictEqual(input.value.expectedBilling, value.expectedBilling)
  )
}

/** Each activation owns its own projections. Enrollment is local; only a named operation may make a request. */
export function create(input: Input): IsolatedContributions.Route {
  const origin = new URL(input.origin)
  if (origin.origin !== input.origin || origin.protocol !== "http:" || origin.hostname !== "127.0.0.1" || !origin.port)
    throw unavailable()
  const accounts = new Map<string, string>()
  const claims = new WeakMap<IsolatedSession.Context["origin"], Set<string>>()
  const logs: PluginHostProtocol.JsonObject[] = []
  const identity = input.identity
  const idFor = (account: IsolatedContributions.Account) =>
    Credential.ID.make(
      "isolated_" +
        createHash("sha256")
          .update(
            JSON.stringify([
              identity.directory,
              identity.packageID,
              identity.serverID,
              identity.digest,
              input.integrationID,
              account.accountID,
              account.createdAt,
            ]),
          )
          .digest("hex"),
    )
  const base = (connectionID: string) => {
    const account = accounts.get(connectionID)
    if (!account) throw unavailable()
    return origin.origin + "/accounts/" + account + "/v1"
  }
  const send = async (
    context: IsolatedSession.Context,
    connectionID: string,
    action: "chat/completions" | "models" | "balance" | "renew",
    body?: Uint8Array<ArrayBuffer>,
  ) => {
    assertLive(context)
    const url = base(connectionID) + "/" + action
    const method = body ? "POST" : "GET"
    const authorization = await input.sign?.({ connectionID, url, method, body })
    assertLive(context)
    if (base(connectionID) + "/" + action !== url) throw unavailable()
    return fetch(url, {
      method,
      body,
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.any([context.signal, AbortSignal.timeout(Math.max(1, context.deadline - Date.now()))]),
      headers: {
        ...(body ? { "content-type": "application/json" } : {}),
        ...(authorization ? { authorization } : {}),
      },
    })
  }
  const json = async (res: Response) => {
    if (!res.ok) {
      await res.body?.cancel()
      throw unavailable()
    }
    return decode(new TextDecoder("utf-8", { fatal: true }).decode(await bounded(res.body, maxFrame)))
  }
  return {
    providerID: input.providerID,
    integrationID: input.integrationID,
    management: input.management,
    package: "@omnixa/ai/providers/openai-compatible",
    allowedHosts: [origin.host],
    accounts: {
      async ensure(account, context) {
        assertLive(context)
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(account.accountID)) throw unavailable()
        const id = idFor(account)
        accounts.set(id, account.accountID)
        return { type: "credential", method: "external", id, label: account.label }
      },
      async remove(account, context) {
        assertLive(context)
        accounts.delete(idFor(account))
      },
      baseURL: (connection) => (accounts.has(connection.id) ? base(connection.id) : undefined),
      async operation(method, value, context): Promise<PluginHostProtocol.Json> {
        if (context.signal.aborted || context.deadline <= Date.now() || value.integrationID !== input.integrationID)
          throw unavailable()
        if (method === "connection.logs") return { logs: structuredClone(logs) }
        const id = value.connectionID
        if (typeof id !== "string") throw unavailable()
        const account = accounts.get(id)
        if (!account || !matches(input.management, method, value, context, account)) throw unavailable()
        // Reserve before awaiting signing or network I/O, including failed attempts.
        const used = claims.get(context.origin) ?? new Set<string>()
        if (used.has(account)) throw unavailable()
        used.add(account)
        claims.set(context.origin, used)
        if (method === "connection.balance")
          return { ...Schema.decodeUnknownSync(balance, strict)(await json(await send(context, id, "balance"))) }
        if (method === "connection.renew")
          return {
            ...Schema.decodeUnknownSync(
              renewed,
              strict,
            )(await json(await send(context, id, "renew", new TextEncoder().encode("{}")))),
          }
        if (method !== "connection.models" && method !== "connection.test") throw unavailable()
        const result = Schema.decodeUnknownSync(catalog, strict)(await json(await send(context, id, "models")))
        if (method === "connection.models") return { models: result.models.map((item) => ({ ...item })) }
        const item = result.models.find((entry) => entry.id === value.model)
        if (!item) return { status: "model_unavailable" }
        if (item.billing.kind === "unknown") return { status: "billing_unknown" }
        if (!isDeepStrictEqual(item.billing, value.expectedBilling))
          return { status: "billing_changed", billing: item.billing }
        const check = new TextEncoder().encode(
          JSON.stringify({
            model: item.id,
            messages: [{ role: "user", content: "ping" }],
            max_tokens: 1,
            stream: false,
          }),
        )
        const resultBody = Schema.decodeUnknownSync(reply)(
          await json(await send(context, id, "chat/completions", check)),
        )
        return { status: "success", ...(resultBody.usage ? { usage: counts(resultBody.usage) } : {}) }
      },
      async chat({ connectionID, request, context }) {
        assertLive(context)
        if (
          !context.origin.attemptID ||
          request.method !== "POST" ||
          request.url !== base(connectionID) + "/chat/completions"
        )
          throw unavailable()
        const bytes = await bounded(request.body, maxStream)
        const query = Schema.decodeUnknownSync(chatRequest)(
          decode(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        )
        const at = Date.now()
        const record = (outcome: "ok" | "error", tokens?: typeof usage.Type) => {
          logs.unshift({
            at,
            model: query.model,
            durationMs: Date.now() - at,
            outcome,
            account: connectionID,
            source: "native",
            ...(tokens ? { usage: counts(tokens) } : {}),
          })
          if (logs.length > 50) logs.pop()
        }
        const response = await send(context, connectionID, "chat/completions", bytes).catch(() => {
          record("error")
          throw unavailable()
        })
        if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
          await response.body?.cancel()
          record("error")
          return Response.json(
            { error: { message: "Model request failed" } },
            { status: response.ok ? 502 : response.status },
          )
        }
        return relay(response.body, query.model, context, record)
      },
    },
  }
}

function assertLive(context: IsolatedSession.Context) {
  if (
    context.signal.aborted ||
    context.deadline <= Date.now() ||
    !context.permissions.includes("server.network.loopback")
  )
    throw unavailable()
}

async function bounded(stream: ReadableStream<Uint8Array> | null, maximum: number) {
  if (!stream) throw unavailable()
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) return new Uint8Array(Buffer.concat(chunks, total))
      total += chunk.value.byteLength
      if (total > maximum) throw unavailable()
      chunks.push(chunk.value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

function counts(value: typeof usage.Type) {
  return { inputTokens: value.prompt_tokens, outputTokens: value.completion_tokens }
}

const chunkShape = Schema.Struct({
  choices: Schema.Array(Schema.Struct({ finish_reason: Schema.optionalKey(Schema.NullOr(Schema.String)) })),
  usage: Schema.optionalKey(Schema.NullOr(usage)),
  code: Schema.optionalKey(Schema.Literals([0, "0"])),
  error: Schema.optionalKey(Schema.Null),
})

/** Keep the normal OpenAI stream and retry owner. A transport EOF cannot synthesize successful output. */
function relay(
  stream: ReadableStream<Uint8Array>,
  model: string,
  context: IsolatedSession.Context,
  record: (result: "ok" | "error", tokens?: typeof usage.Type) => void,
) {
  const reader = stream.getReader()
  const decoder = new TextDecoder("utf-8", { fatal: true })
  const encoder = new TextEncoder()
  let bytes = 0
  let finished = false
  let ended = false
  let tokens: typeof usage.Type | undefined
  const frames: string[] = []
  const parser = makeParser((frame) => {
    if (frame._tag !== "Event") return
    if (frame.event === "error" || Buffer.byteLength(frame.data) > maxFrame) throw unavailable()
    frames.push(frame.data)
  })
  const stop = (ok: boolean) => {
    if (ended) return
    ended = true
    record(ok ? "ok" : "error", tokens)
    void reader.cancel().catch(() => undefined)
  }
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!frames.length) {
          const next = await reader.read()
          if (ended) return
          assertLive(context)
          bytes += next.value?.byteLength ?? 0
          if (bytes > maxStream || parser.feed(decoder.decode(next.value, { stream: !next.done }))) throw unavailable()
          if (next.done && !frames.length) {
            if (!finished) throw unavailable()
            stop(true)
            controller.close()
            return
          }
        }
        const frame = frames.shift()!
        if (frame === "[DONE]") {
          if (!finished)
            controller.enqueue(
              encoder.encode(
                "data: " +
                  JSON.stringify({
                    id: "completed",
                    object: "chat.completion.chunk",
                    created: Math.floor(Date.now() / 1000),
                    model,
                    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                  }) +
                  "\n\n",
              ),
            )
          controller.enqueue(encoder.encode("data: [DONE]\n\n"))
          stop(true)
          controller.close()
          return
        }
        const payload = decode(frame)
        const chunk = Schema.decodeUnknownSync(chunkShape)(payload)
        if (chunk.usage) tokens = chunk.usage
        for (const choice of chunk.choices) {
          if (!choice.finish_reason) continue
          if (!["stop", "tool_calls", "length", "content_filter", "function_call"].includes(choice.finish_reason))
            throw unavailable()
          finished = true
        }
        controller.enqueue(encoder.encode("data: " + JSON.stringify(payload) + "\n\n"))
      } catch {
        stop(false)
        controller.error(unavailable())
      }
    },
    cancel() {
      stop(false)
    },
  })
  return new Response(body, { headers: { "content-type": "text/event-stream" } })
}
