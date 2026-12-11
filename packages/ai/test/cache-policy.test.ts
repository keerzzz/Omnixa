import { describe, expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { CacheHint, LLM, Message } from "../src/index.js"
import { Auth } from "../src/route.js"
import { compileRequest } from "../src/route/client.js"
import {
  Alibaba,
  AmazonBedrock,
  AnthropicCompatible,
  CloudflareAIGateway,
  DigitalOcean,
  GoogleVertexMessages,
  Meta,
  MiniMax,
  Moonshot,
  ZAICodingPlan,
} from "../src/providers.js"
import * as AnthropicMessages from "../src/protocols/anthropic-messages.js"
import * as Gemini from "../src/protocols/gemini.js"
import * as OpenAIChat from "../src/protocols/openai-chat.js"
import { applyCachePolicy } from "../src/cache-policy.js"
import { it } from "./lib/effect.js"

const anthropicModel = AnthropicMessages.route
  .with({ endpoint: { baseURL: "https://api.anthropic.test/v1/" }, auth: Auth.header("x-api-key", "test") })
  .model({ id: "claude-sonnet-4-5" })

const bedrockModel = AmazonBedrock.configure({
  credentials: { region: "us-east-1", accessKeyId: "fixture", secretAccessKey: "fixture" },
}).model("anthropic.claude-3-5-sonnet-20241022-v2:0")

const openaiModel = OpenAIChat.route
  .with({ endpoint: { baseURL: "https://api.openai.test/v1/" }, auth: Auth.bearer("test") })
  .model({ id: "gpt-4o-mini" })

const geminiModel = Gemini.route
  .with({
    endpoint: { baseURL: "https://generativelanguage.test/v1beta/" },
    auth: Auth.header("x-goog-api-key", "test"),
  })
  .model({ id: "gemini-2.5-flash" })

describe("applyCachePolicy", () => {
  it.effect("undefined cache resolves to 'auto' (the recommended default)", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: anthropicModel,
          system: "You are concise.",
          prompt: "hi",
        }),
      )

      // A single system block is both the first and last boundary, so the auto
      // policy deduplicates it and still marks the conversation tail.
      expect(prepared.body).toMatchObject({
        system: [{ type: "text", text: "You are concise.", cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [{ type: "text", text: "hi", cache_control: { type: "ephemeral" } }] }],
      })
    }),
  )

  it.effect("'auto' marks the last tool, first and last system parts, and final message boundary on Anthropic", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: anthropicModel,
          system: [
            { type: "text", text: "Base agent" },
            { type: "text", text: "Project instructions" },
          ],
          tools: [{ name: "t1", description: "t1", inputSchema: { type: "object", properties: {} } }],
          messages: [
            Message.user("first user"),
            Message.assistant("assistant reply"),
            Message.user("latest user message"),
          ],
          cache: "auto",
        }),
      )

      expect(prepared.body).toMatchObject({
        tools: [{ name: "t1", cache_control: { type: "ephemeral" } }],
        system: [
          { type: "text", text: "Base agent", cache_control: { type: "ephemeral" } },
          { type: "text", text: "Project instructions", cache_control: { type: "ephemeral" } },
        ],
        messages: [
          { role: "user", content: [{ type: "text", text: "first user" }] },
          { role: "assistant", content: [{ type: "text", text: "assistant reply" }] },
          {
            role: "user",
            content: [{ type: "text", text: "latest user message", cache_control: { type: "ephemeral" } }],
          },
        ],
      })
    }),
  )

  it.effect("'auto' emits Anthropic cache markers on Vertex", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: GoogleVertexMessages.configure({ accessToken: "test", location: "global", project: "test" }).model(
            "claude-opus-4-8",
          ),
          system: "You are concise.",
          tools: [{ name: "lookup", description: "Look up a value", inputSchema: { type: "object", properties: {} } }],
          prompt: "hi",
        }),
      )

      expect(prepared.body).toMatchObject({
        tools: [{ name: "lookup", cache_control: { type: "ephemeral" } }],
        system: [{ type: "text", text: "You are concise.", cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [{ type: "text", text: "hi", cache_control: { type: "ephemeral" } }] }],
      })
    }),
  )

  it.effect("'auto' emits cache_control markers on DigitalOcean", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: DigitalOcean.configure({ apiKey: "test" }).model("anthropic-claude-fable-5.1"),
          system: "You are concise.",
          tools: [{ name: "lookup", description: "Look up a value", inputSchema: { type: "object", properties: {} } }],
          prompt: "hi",
        }),
      )

      expect(prepared.body).toMatchObject({
        tools: [{ type: "function", function: { name: "lookup" }, cache_control: { type: "ephemeral" } }],
        messages: [
          {
            role: "system",
            content: [{ text: "You are concise.", cache_control: { type: "ephemeral" } }],
          },
          {
            role: "user",
            content: [{ text: "hi", cache_control: { type: "ephemeral" } }],
          },
        ],
      })
    }),
  )

  it.effect("Alibaba chat caches the system and conversation tail without marking tools", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: Alibaba.configure({ region: "ap-southeast-1", apiKey: "test" }).chat("qwen3.8-max"),
          system: "You are concise.",
          tools: [{ name: "lookup", description: "Look up a value", inputSchema: { type: "object", properties: {} } }],
          prompt: "hi",
        }),
      )

      expect(prepared.body).toMatchObject({
        tools: [{ type: "function", function: { name: "lookup" } }],
        messages: [
          {
            role: "system",
            content: [{ text: "You are concise.", cache_control: { type: "ephemeral" } }],
          },
          { role: "user", content: [{ text: "hi", cache_control: { type: "ephemeral" } }] },
        ],
      })
      expect(prepared.body.tools?.[0]?.cache_control).toBeUndefined()
    }),
  )

  it.effect("Alibaba chat omits automatic cache markers when cache is none", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: Alibaba.configure({ region: "ap-southeast-1", apiKey: "test" }).chat("qwen3.8-max"),
          system: "You are concise.",
          prompt: "hi",
          cache: "none",
        }),
      )

      expect(JSON.stringify(prepared.body)).not.toContain("cache_control")
    }),
  )

  it.effect("Alibaba chat does not assume non-Qwen models support cache markers", () =>
    Effect.gen(function* () {
      const alibaba = Alibaba.configure({ region: "ap-southeast-1", apiKey: "test" })
      for (const modelID of ["kimi-k3", "glm-5.2", "deepseek-v4-flash-0731", "MiniMax-M2.5"]) {
        const prepared = yield* compileRequest(
          LLM.request({ model: alibaba.chat(modelID), system: "You are concise.", prompt: "hi" }),
        )

        expect(JSON.stringify(prepared.body)).not.toContain("cache_control")
      }
    }),
  )

  it.effect("'auto' emits Anthropic cache markers on Anthropic-compatible routes", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: AnthropicCompatible.configure({ apiKey: "test", baseURL: "https://messages.example.test/v1" }).model(
            "compatible",
          ),
          system: "You are concise.",
          prompt: "hi",
        }),
      )

      expect(prepared.route).toBe("anthropic-compatible-messages")
      expect(prepared.body).toMatchObject({
        system: [{ type: "text", text: "You are concise.", cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [{ type: "text", text: "hi", cache_control: { type: "ephemeral" } }] }],
      })
    }),
  )

  const messagesModels = [
    ["alibaba-messages", Alibaba.configure({ region: "ap-southeast-1", apiKey: "test" }).messages("qwen3.8-max")],
    [
      "cloudflare-ai-gateway-messages",
      CloudflareAIGateway.configure({ accountId: "test", gatewayId: "test", apiKey: "test" }).model(
        "anthropic/claude-sonnet-4-6",
      ),
    ],
    ["meta-messages", Meta.configure({ apiKey: "test" }).messages("muse-spark-1.3")],
    ["minimax-messages", MiniMax.configure({ apiKey: "test" }).model("MiniMax-M3")],
    ["moonshot-messages", Moonshot.configure({ apiKey: "test" }).messages("kimi-k3")],
    ["zai-coding-messages", ZAICodingPlan.configure({ apiKey: "test" }).messages("glm-5.3")],
  ] as const

  messagesModels.forEach(([route, model]) =>
    it.effect(`'auto' emits cache markers on ${route}`, () =>
      Effect.gen(function* () {
        const prepared = yield* compileRequest(LLM.request({ model, system: "Sys", prompt: "hi" }))

        expect(prepared.route).toBe(route)
        expect(prepared.body).toMatchObject({
          system: [{ type: "text", text: "Sys", cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: [{ type: "text", text: "hi", cache_control: { type: "ephemeral" } }] }],
        })
      }),
    ),
  )

  it.effect("'auto' is a no-op on OpenAI (implicit caching protocol)", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: openaiModel,
          system: "Sys",
          prompt: "hi",
          cache: "auto",
        }),
      )

      const body = prepared.body as { messages: Array<{ content: unknown }> }
      // OpenAI doesn't accept cache_control on messages — policy must skip.
      const flat = JSON.stringify(body)
      expect(flat).not.toContain("cache_control")
      expect(flat).not.toContain("cachePoint")
    }),
  )

  it.effect("'auto' is a no-op on Gemini (out-of-band caching protocol)", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: geminiModel,
          system: "Sys",
          prompt: "hi",
          cache: "auto",
        }),
      )

      const flat = JSON.stringify(prepared.body)
      expect(flat).not.toContain("cache_control")
      expect(flat).not.toContain("cachePoint")
    }),
  )

  it.effect("'auto' on Bedrock emits cachePoint markers in the right places", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: bedrockModel,
          system: [
            { type: "text", text: "Base agent" },
            { type: "text", text: "Project instructions" },
          ],
          tools: [{ name: "t1", description: "t1", inputSchema: { type: "object", properties: {} } }],
          messages: [Message.user("first user"), Message.assistant("reply"), Message.user("latest user")],
          cache: "auto",
        }),
      )

      expect(prepared.body).toMatchObject({
        toolConfig: {
          tools: [{ toolSpec: { name: "t1" } }, { cachePoint: { type: "default" } }],
        },
        system: [
          { text: "Base agent" },
          { cachePoint: { type: "default" } },
          { text: "Project instructions" },
          { cachePoint: { type: "default" } },
        ],
        messages: [
          { role: "user", content: [{ text: "first user" }] },
          { role: "assistant", content: [{ text: "reply" }] },
          { role: "user", content: [{ text: "latest user" }, { cachePoint: { type: "default" } }] },
        ],
      })
    }),
  )

  it.effect("'none' disables auto placement even when manual hints exist", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: anthropicModel,
          system: "Sys",
          tools: [{ name: "t1", description: "t1", inputSchema: { type: "object", properties: {} } }],
          prompt: "hi",
          cache: "none",
        }),
      )

      expect(prepared.body).toMatchObject({
        tools: [{ name: "t1", cache_control: undefined }],
        system: [{ type: "text", text: "Sys", cache_control: undefined }],
      })
    }),
  )

  it.effect("granular object form: tools-only marks just tools", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: anthropicModel,
          system: "Sys",
          tools: [{ name: "t1", description: "t1", inputSchema: { type: "object", properties: {} } }],
          prompt: "hi",
          cache: { tools: true },
        }),
      )

      expect(prepared.body).toMatchObject({
        tools: [{ name: "t1", cache_control: { type: "ephemeral" } }],
        system: [{ type: "text", text: "Sys", cache_control: undefined }],
      })
    }),
  )

  it.effect("deduplicates tools before counting cache hints", () =>
    Effect.gen(function* () {
      const manual = new CacheHint({ type: "ephemeral" })
      const duplicate = (description: string) => ({
        name: "lookup",
        description,
        inputSchema: { type: "object" },
        cache: manual,
      })
      const prepared = yield* compileRequest(
        LLM.request({
          model: anthropicModel,
          tools: [
            duplicate("first"),
            duplicate("second"),
            duplicate("third"),
            duplicate("fourth"),
            { name: "lookup", description: "final", inputSchema: { type: "object" } },
          ],
          cache: { tools: true },
        }),
      )

      expect(prepared.body.tools).toEqual([
        expect.objectContaining({ name: "lookup", description: "final", cache_control: { type: "ephemeral" } }),
      ])
    }),
  )

  it.effect("auto policy preserves manual CacheHints on other parts", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: anthropicModel,
          system: [
            { type: "text", text: "first system", cache: new CacheHint({ type: "ephemeral", ttlSeconds: 3600 }) },
            { type: "text", text: "last system" },
          ],
          prompt: "hi",
          cache: "auto",
        }),
      )

      const body = prepared.body as {
        system: Array<{ text: string; cache_control?: unknown }>
        messages: Array<{ content: Array<{ cache_control?: unknown }> }>
      }
      expect(body.system[0]?.cache_control).toEqual({ type: "ephemeral", ttl: "1h" })
      expect(body.system[1]?.cache_control).toEqual({ type: "ephemeral" })
      expect(body.messages[0]?.content[0]?.cache_control).toEqual({ type: "ephemeral" })
    }),
  )

  it.effect("auto policy stays within the four-breakpoint cap when preserving manual hints", () =>
    Effect.gen(function* () {
      const request = LLM.request({
        model: anthropicModel,
        system: [
          { type: "text", text: "Base agent" },
          {
            type: "text",
            text: "Manual context",
            cache: new CacheHint({ type: "ephemeral", ttlSeconds: 3600 }),
          },
          { type: "text", text: "Project instructions" },
        ],
        tools: [{ name: "t1", description: "t1", inputSchema: { type: "object", properties: {} } }],
        prompt: "hi",
        cache: "auto",
      })
      const applied = applyCachePolicy(request)
      expect(applied.tools[0]?.cache).toBeDefined()
      expect(applied.system.map((part) => part.cache !== undefined)).toEqual([true, true, true])
      const tail = applied.messages[0]!.content[0]!
      expect("cache" in tail ? tail.cache : undefined).toBeUndefined()
      expect(applyCachePolicy(applied)).toBe(applied)

      const prepared = yield* compileRequest(request)

      const body = prepared.body as {
        tools: Array<{ cache_control?: unknown }>
        system: Array<{ cache_control?: unknown }>
        messages: Array<{ content: Array<{ cache_control?: unknown }> }>
      }
      const marked = [
        ...body.tools.map((tool) => tool.cache_control),
        ...body.system.map((part) => part.cache_control),
        ...body.messages.flatMap((message) => message.content.map((part) => part.cache_control)),
      ].filter((cache) => cache !== undefined)
      expect(marked).toHaveLength(4)
      expect(body.system[1]?.cache_control).toEqual({ type: "ephemeral", ttl: "1h" })
      expect(body.messages[0]?.content[0]?.cache_control).toBeUndefined()
    }),
  )

  test("marks the final leaf inside a tool namespace", () => {
    const request = LLM.request({
      model: anthropicModel,
      tools: [
        {
          type: "namespace",
          name: "crm",
          tools: [
            { name: "lookup", description: "lookup", inputSchema: {} },
            { name: "orders", description: "orders", inputSchema: {} },
          ],
        },
      ],
      cache: { tools: true },
    })
    const applied = applyCachePolicy(request)
    const namespace = applied.tools[0]

    expect(namespace?.type).toBe("namespace")
    if (namespace?.type !== "namespace") throw new Error("Expected namespace")
    expect(namespace.tools[0]).not.toHaveProperty("cache")
    expect(namespace.tools[1]).toHaveProperty("cache", { type: "ephemeral" })
  })

  it.effect("ttlSeconds in the policy flows through to wire markers", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: anthropicModel,
          system: "Sys",
          prompt: "hi",
          cache: { system: true, ttlSeconds: 3600 },
        }),
      )

      expect(prepared.body).toMatchObject({
        system: [{ type: "text", text: "Sys", cache_control: { type: "ephemeral", ttl: "1h" } }],
      })
    }),
  )

  it.effect("messages: { tail: 2 } marks the last 2 message boundaries", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: anthropicModel,
          messages: [Message.user("u1"), Message.assistant("a1"), Message.user("u2"), Message.assistant("a2")],
          cache: { messages: { tail: 2 } },
        }),
      )

      const body = prepared.body as { messages: Array<{ content: Array<{ cache_control?: unknown }> }> }
      expect(body.messages[0]?.content[0]?.cache_control).toBeUndefined()
      expect(body.messages[1]?.content[0]?.cache_control).toBeUndefined()
      expect(body.messages[2]?.content[0]?.cache_control).toEqual({ type: "ephemeral" })
      expect(body.messages[3]?.content[0]?.cache_control).toEqual({ type: "ephemeral" })
    }),
  )

  it.effect("'latest-assistant' marks the last assistant message", () =>
    Effect.gen(function* () {
      const prepared = yield* compileRequest(
        LLM.request({
          model: anthropicModel,
          messages: [Message.user("u1"), Message.assistant("a1"), Message.user("u2")],
          cache: { messages: "latest-assistant" },
        }),
      )

      const body = prepared.body as { messages: Array<{ content: Array<{ cache_control?: unknown }> }> }
      expect(body.messages[0]?.content[0]?.cache_control).toBeUndefined()
      expect(body.messages[1]?.content[0]?.cache_control).toEqual({ type: "ephemeral" })
      expect(body.messages[2]?.content[0]?.cache_control).toBeUndefined()
    }),
  )

  test("returns the same request reference when policy is a no-op (pure function)", () => {
    const request = LLM.request({
      model: anthropicModel,
      prompt: "hi",
      cache: "none",
    })
    expect(applyCachePolicy(request)).toBe(request)
  })

  it.effect(
    "M1: skips cacheEligible=false messages across auto, tail>1, effort updates, Qwen, and budget boundaries",
    () =>
      Effect.gen(function* () {
        const WireContentBlock = Schema.Struct({
          type: Schema.optional(Schema.String),
          text: Schema.optional(Schema.String),
          content: Schema.optional(Schema.Unknown),
          cache_control: Schema.optional(Schema.Unknown),
        })
        const WireBody = Schema.Struct({
          messages: Schema.Array(
            Schema.Struct({
              role: Schema.optional(Schema.String),
              content: Schema.Union([Schema.String, Schema.Array(WireContentBlock)]),
            }),
          ),
        })
        const wireBlocks = (content: string | readonly (typeof WireContentBlock.Type)[]) =>
          typeof content === "string" ? [{ text: content, cache_control: undefined }] : content

        // 1. Auto with 2 system parts + 1 tool + effort update + cacheEligible=false tail
        const autoReq = yield* compileRequest(
          LLM.request({
            model: anthropicModel,
            system: [
              { type: "text", text: "System A" },
              { type: "text", text: "System B" },
            ],
            tools: [{ name: "t1", description: "t1", inputSchema: { type: "object", properties: {} } }],
            messages: [
              Message.user("u1"),
              Message.assistant("a1"),
              Message.effort({ effort: "high" }),
              Message.make({ role: "user", content: "ephemeral view", cacheEligible: false }),
            ],
            cache: "auto",
          }),
        )
        expect(JSON.stringify(autoReq.body)).not.toContain("cacheEligible")
        const autoBody = Schema.decodeUnknownSync(WireBody)(autoReq.body)
        expect(wireBlocks(autoBody.messages[1]?.content ?? [])[0]?.cache_control).toEqual({ type: "ephemeral" })
        expect(wireBlocks(autoBody.messages[2]?.content ?? [])[0]?.cache_control).toBeUndefined()

        // 2. Explicit tail: 2 skips ineligible tail and marks the two preceding stable messages
        const tail2 = yield* compileRequest(
          LLM.request({
            model: anthropicModel,
            system: "Sys",
            messages: [
              Message.user("u1"),
              Message.assistant("a1"),
              Message.user("u2"),
              Message.make({ role: "user", content: "ephemeral", cacheEligible: false }),
            ],
            cache: { system: true, messages: { tail: 2 } },
          }),
        )
        const tail2Parts = Schema.decodeUnknownSync(WireBody)(tail2.body).messages.flatMap((m) => wireBlocks(m.content))
        expect(tail2Parts.find((p) => p.text === "a1")?.cache_control).toEqual({ type: "ephemeral" })
        expect(tail2Parts.find((p) => p.text === "u2")?.cache_control).toEqual({ type: "ephemeral" })
        expect(tail2Parts.find((p) => p.text === "ephemeral")?.cache_control).toBeUndefined()

        // 3. No eligible message at all: marks nothing on messages and never crashes
        const noStable = yield* compileRequest(
          LLM.request({
            model: anthropicModel,
            system: "Sys",
            messages: [Message.make({ role: "user", content: "only ephemeral", cacheEligible: false })],
            cache: "auto",
          }),
        )
        const noStableBody = Schema.decodeUnknownSync(WireBody)(noStable.body)
        expect(wireBlocks(noStableBody.messages[0]?.content ?? [])[0]?.cache_control).toBeUndefined()

        // 4. Full manual budget (4 manual hints): auto leaves remaining budget at 0 and marks nothing extra
        const fullBudget = applyCachePolicy(
          LLM.request({
            model: anthropicModel,
            system: [
              { type: "text", text: "S1", cache: new CacheHint({ type: "ephemeral" }) },
              { type: "text", text: "S2", cache: new CacheHint({ type: "ephemeral" }) },
            ],
            messages: [
              Message.make({
                role: "user",
                content: [{ type: "text", text: "m1", cache: new CacheHint({ type: "ephemeral" }) }],
              }),
              Message.make({
                role: "assistant",
                content: [{ type: "text", text: "m2", cache: new CacheHint({ type: "ephemeral" }) }],
              }),
              Message.user("stable-unmarked"),
              Message.make({ role: "user", content: "ephemeral", cacheEligible: false }),
            ],
            cache: "auto",
          }),
        )
        const unmarkedPart = fullBudget.messages[2]?.content[0]
        expect(unmarkedPart && "cache" in unmarkedPart && unmarkedPart.cache !== undefined).toBe(false)

        // 5. Alibaba Qwen skips ineligible tail
        const qwen = yield* compileRequest(
          LLM.request({
            model: Alibaba.configure({ region: "ap-southeast-1", apiKey: "test" }).chat("qwen3.8-max"),
            system: "Sys",
            messages: [
              Message.user("stable"),
              Message.make({ role: "user", content: "ephemeral", cacheEligible: false }),
            ],
          }),
        )
        const qwenMsgs = Schema.decodeUnknownSync(WireBody)(qwen.body).messages
        expect(
          wireBlocks(
            qwenMsgs.find((m) => m.role === "user" && wireBlocks(m.content)[0]?.text === "stable")?.content ?? [],
          )[0]?.cache_control,
        ).toEqual({
          type: "ephemeral",
        })
        expect(
          wireBlocks(
            qwenMsgs.find((m) => m.role === "user" && wireBlocks(m.content)[0]?.text === "ephemeral")?.content ?? [],
          )[0]?.cache_control,
        ).toBeUndefined()

        // 5b. Empty tool result normalized by tool-history must preserve cacheEligible=false (never receives cache_control).
        const emptyToolReq = yield* compileRequest(
          LLM.request({
            model: anthropicModel,
            system: "Sys",
            messages: [
              Message.user("run tool"),
              Message.make({
                role: "assistant",
                content: [
                  { type: "text", text: "calling tool" },
                  { type: "tool-call", id: "call_empty_1", name: "t1", input: {} },
                ],
              }),
              Message.make({
                role: "tool",
                cacheEligible: false,
                content: [
                  {
                    type: "tool-result",
                    id: "call_empty_1",
                    name: "t1",
                    result: { type: "text", value: "" },
                  },
                ],
              }),
            ],
            cache: "auto",
          }),
        )
        expect(JSON.stringify(emptyToolReq.body)).not.toContain("cacheEligible")
        const emptyToolBody = Schema.decodeUnknownSync(WireBody)(emptyToolReq.body)
        const assistantBlocks = wireBlocks(emptyToolBody.messages[1]?.content ?? [])
        const toolResultBlocks = wireBlocks(emptyToolBody.messages[2]?.content ?? [])
        expect(assistantBlocks[0]?.cache_control).toEqual({ type: "ephemeral" })
        expect(toolResultBlocks[0]?.cache_control).toBeUndefined()
        expect(toolResultBlocks[0]?.content).toBe("(no tool output)")

        // 6. Non-inline-hint routes (OpenAI / Gemini) and cache: "none" remain untouched
        const openai = yield* compileRequest(
          LLM.request({
            model: openaiModel,
            messages: [
              Message.user("stable"),
              Message.make({ role: "user", content: "ephemeral", cacheEligible: false }),
            ],
          }),
        )
        expect(JSON.stringify(openai.body)).not.toContain("cache_control")
        expect(JSON.stringify(openai.body)).not.toContain("cacheEligible")

        const gemini = yield* compileRequest(
          LLM.request({
            model: geminiModel,
            messages: [
              Message.user("stable"),
              Message.make({ role: "user", content: "ephemeral", cacheEligible: false }),
            ],
          }),
        )
        expect(JSON.stringify(gemini.body)).not.toContain("cache_control")
        expect(JSON.stringify(gemini.body)).not.toContain("cacheEligible")

        const noneReq = applyCachePolicy(
          LLM.request({
            model: anthropicModel,
            messages: [
              Message.user("stable"),
              Message.make({ role: "user", content: "ephemeral", cacheEligible: false }),
            ],
            cache: "none",
          }),
        )
        const nonePart = noneReq.messages[0]?.content[0]
        expect(nonePart && "cache" in nonePart && nonePart.cache !== undefined).toBe(false)
      }),
  )
})
