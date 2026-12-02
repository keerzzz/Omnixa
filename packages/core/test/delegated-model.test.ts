import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { Effect, Redacted, Schema } from "effect"
import { Config } from "@omnixa/schema/config"
import { ConfigProvider } from "@omnixa/schema/config/provider"
import { Credential } from "@omnixa/core/credential"
import { Model } from "@omnixa/core/model"
import { ClaudeCodeSdkAdapter } from "@omnixa/core/tool/claude-code-sdk"
import { resolveDelegatedRoute } from "@omnixa/core/tool/delegated-model"
import { tmpdir } from "./fixture/tmpdir"

const selection = Schema.decodeUnknownSync(ConfigProvider.DelegatedModel)({
  providerID: "gateway",
  modelID: "friendly",
  credentialID: "account-b",
})
const adapter = ClaudeCodeSdkAdapter.adapter
const definition = {
  package: "@omnixa/ai/providers/anthropic-compatible",
  settings: { baseURL: "https://fixture.invalid/api/v1" },
  models: { friendly: { modelID: "exact-model" } },
}
const doc = Schema.decodeUnknownSync(Config.Document)({
  type: "document",
  info: { providers: { gateway: definition } },
})
const catalog = {
  get: () =>
    Effect.succeed({
      ...Model.Info.default(selection.providerID, selection.modelID),
      modelID: Model.ID.make("exact-model"),
    }),
}
const account = Schema.decodeUnknownSync(Credential.Info)({
  id: "account-b",
  integrationID: "gateway",
  label: "Second",
  value: { type: "key", key: "fixture-only" },
})
const credentials = { get: () => Effect.succeed(account) }

test("binds the exact account and API id and refuses unsupported CLI, missing model or foreign accounts", async () => {
  const route = await Effect.runPromise(resolveDelegatedRoute(selection, [doc], adapter, catalog, credentials))
  expect(route.baseURL).toBe("https://fixture.invalid/api")
  expect(route.apiModelID).toBe(Model.ID.make("exact-model"))
  expect(JSON.stringify(route)).not.toContain("fixture-only")
  for (const run of [
    resolveDelegatedRoute(selection, [], adapter, catalog, credentials),
    resolveDelegatedRoute(selection, [doc], adapter.forCommand!("custom-cli"), catalog, credentials),
    resolveDelegatedRoute(selection, [doc], { name: "codex" }, catalog, credentials),
    resolveDelegatedRoute(selection, [doc], adapter, { get: () => Effect.succeed(undefined) }, credentials),
    resolveDelegatedRoute(selection, [doc], adapter, catalog, { get: () => Effect.succeed(undefined) }),
    resolveDelegatedRoute(selection, [doc], adapter, catalog, {
      get: () =>
        Effect.succeed(
          new Credential.Info({
            ...account,
            integrationID: Schema.decodeUnknownSync(Credential.Info.fields.integrationID)("another-provider"),
          }),
        ),
    }),
  ])
    expect((await Effect.runPromiseExit(run))._tag).toBe("Failure")
})

test("separate invocations get separate homes, keys and models; official environment stays unchanged", async () => {
  await using work = await tmpdir()
  const homes: string[] = []
  const keys: string[] = []
  const models: string[] = []
  const original = process.env.ANTHROPIC_API_KEY
  const cli = ClaudeCodeSdkAdapter.makeClaudeCodeSdkAdapter({
    query(input) {
      const env = input.options!.env!
      expect(input.options?.persistSession).toBe(false)
      expect(input.options?.settingSources).toEqual([])
      expect(env.HOME).not.toBe(process.env.HOME)
      expect(existsSync(env.CLAUDE_CONFIG_DIR!)).toBe(true)
      expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined()
      expect(env.OPENAI_API_KEY).toBeUndefined()
      homes.push(env.HOME!)
      keys.push(env.ANTHROPIC_API_KEY!)
      models.push(input.options!.model!)
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: "result", result: "ok", session_id: "session", uuid: "message" }
        },
      }
    },
  })
  const route = await Effect.runPromise(resolveDelegatedRoute(selection, [doc], adapter, catalog, credentials))
  for (const id of ["a", "b"]) {
    expect(
      (
        await Effect.runPromise(
          cli.execute({
            cwd: work.path,
            prompt: "fixture",
            readOnly: true,
            delegatedRoute: { ...route, apiKey: Redacted.make(id), apiModelID: id },
          }),
        )
      ).status,
    ).toBe("success")
  }
  expect(new Set(homes).size).toBe(2)
  expect(homes.some(existsSync)).toBe(false)
  expect(keys).toEqual(["a", "b"])
  expect(models).toEqual(["a", "b"])
  expect(process.env.ANTHROPIC_API_KEY).toBe(original)
})

test("isolated SDK diagnostics redact the selected credential before returning task history", async () => {
  await using work = await tmpdir()
  const route = await Effect.runPromise(resolveDelegatedRoute(selection, [doc], adapter, catalog, credentials))
  for (const thrown of [false, true]) {
    const cli = ClaudeCodeSdkAdapter.makeClaudeCodeSdkAdapter({
      query() {
        if (thrown) throw new Error("Rejected example credential: fixture-only")
        return {
          async *[Symbol.asyncIterator]() {
            yield {
              type: "result",
              is_error: true,
              result: "Bad credential: fixture-only",
              session_id: "fixture",
              uuid: "message",
            }
          },
        }
      },
    })
    const result = await Effect.runPromise(
      cli.execute({ cwd: work.path, prompt: "diagnostic", readOnly: true, delegatedRoute: route }),
    )
    expect(result.status).toBe("failed")
    expect(JSON.stringify(result)).not.toContain("fixture-only")
  }
})

test("cancelling one live invocation cleans only its own profile", async () => {
  await using work = await tmpdir()
  const started = [Promise.withResolvers<string>(), Promise.withResolvers<string>()]
  const finish = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const route = await Effect.runPromise(resolveDelegatedRoute(selection, [doc], adapter, catalog, credentials))
  const cli = ClaudeCodeSdkAdapter.makeClaudeCodeSdkAdapter({
    query(input) {
      const i = input.options?.model === "a" ? 0 : 1
      const home = input.options?.env?.HOME
      if (!home) throw new Error("Expected an isolated SDK home")
      started[i].resolve(home)
      return {
        close: () => finish[i].resolve(),
        async *[Symbol.asyncIterator]() {
          await finish[i].promise
          yield { type: "result", result: "ok", session_id: "fixture", uuid: "message" }
        },
      }
    },
  })
  const stop = new AbortController()
  const first = Effect.runPromiseExit(
    cli.execute({ cwd: work.path, prompt: "a", readOnly: true, delegatedRoute: { ...route, apiModelID: "a" } }),
    { signal: stop.signal },
  )
  const a = await started[0].promise
  const second = Effect.runPromise(
    cli.execute({ cwd: work.path, prompt: "b", readOnly: true, delegatedRoute: { ...route, apiModelID: "b" } }),
  )
  const b = await started[1].promise
  try {
    expect(a).not.toBe(b)
    expect(existsSync(a)).toBe(true)
    stop.abort()
    expect((await first)._tag).toBe("Failure")
    expect(existsSync(a)).toBe(false)
    expect(existsSync(b)).toBe(true)
  } finally {
    stop.abort()
    finish[1].resolve()
  }
  expect((await second).status).toBe("success")
  expect(existsSync(b)).toBe(false)
})

// Opt-in: run inside a loopback-only network namespace, with the user's installed CLI and no real provider.
test.skipIf(process.env.OMNIXA_TEST_CLAUDE_LOOPBACK !== "1")(
  "installed Claude CLI sends the selected raw model and key to the loopback provider",
  async () => {
    await using work = await tmpdir()
    const official = process.env.OMNIXA_TEST_HOME
    if (!official || official !== process.env.HOME)
      throw new Error("Use the Core package test wrapper with an isolated home")
    const dir = path.join(official, ".claude")
    await mkdir(dir, { recursive: true })
    const original = {
      "settings.json": JSON.stringify({ model: "terminal-model", availableModels: ["terminal-model"] }),
      ".credentials.json": JSON.stringify({ fixture: "terminal-account" }),
    }
    for (const [name, text] of Object.entries(original)) await writeFile(path.join(dir, name), text, { flag: "wx" })
    const requests: { path: string; model: string; correctKey: boolean }[] = []
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        if (!url.pathname.endsWith("/messages")) return Response.json({ input_tokens: 10 })
        const payload = Schema.decodeUnknownSync(
          Schema.Struct({ model: Schema.String, stream: Schema.optionalKey(Schema.Boolean) }),
        )(await req.json())
        requests.push({
          path: url.pathname,
          model: payload.model,
          correctKey: req.headers.get("x-api-key") === "fixture-only",
        })
        const message = {
          type: "message",
          id: "msg_fixture",
          role: "assistant",
          model: payload.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 0 },
        }
        if (!payload.stream)
          return Response.json({ ...message, content: [{ type: "text", text: "fixture ok" }], stop_reason: "end_turn" })
        const events = [
          { type: "message_start", message },
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "fixture ok" } },
          { type: "content_block_stop", index: 0 },
          {
            type: "message_delta",
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { output_tokens: 2 },
          },
          { type: "message_stop" },
        ]
        return new Response(
          events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } },
        )
      },
    })
    try {
      const document = Schema.decodeUnknownSync(Config.Document)({
        type: "document",
        info: { providers: { gateway: { ...definition, settings: { baseURL: `${server.url.origin}/gateway/v1` } } } },
      })
      const route = await Effect.runPromise(resolveDelegatedRoute(selection, [document], adapter, catalog, credentials))
      const result = await Effect.runPromise(
        ClaudeCodeSdkAdapter.adapter.execute!({
          cwd: work.path,
          prompt: "Reply with ok",
          readOnly: true,
          timeoutMs: 15000,
          delegatedRoute: route,
        }),
      )
      expect(requests.length).toBeGreaterThan(0)
      expect(
        requests.every((r) => r.path === "/gateway/v1/messages" && r.model === "exact-model" && r.correctKey),
      ).toBe(true)
      expect(result.status).toBe("success")
      expect(result.summary).toContain("fixture ok")
      for (const [name, text] of Object.entries(original))
        expect(await Bun.file(path.join(dir, name)).text()).toBe(text)
    } finally {
      await server.stop(true)
    }
  },
  25000,
)
