import { expect } from "bun:test"
import { Effect, Schema } from "effect"
import { LLM, LLMRequest, Message } from "../../src/index.js"
import { LLMClient } from "../../src/route/client.js"
import { Anthropic, GoogleVertexMessages, OpenAI } from "../../src/providers/index.js"
import { testEffect } from "../lib/effect.js"
import { dynamicResponse, fixedResponse } from "../lib/http.js"
import { sseEvents } from "../lib/sse.js"

for (const fixture of [
  {
    name: "empty iterations fall back to top-level usage without claiming single-iteration window",
    usage: { input_tokens: 2, output_tokens: 3, cache_read_input_tokens: null, iterations: [] },
    expected: {
      inputTokens: 2,
      outputTokens: 3,
      totalTokens: 5,
      contextTokens: undefined,
      contextOutputTokens: undefined,
      windowScope: undefined,
    },
  },
  {
    name: "compaction-only usage has no post-compaction context size",
    usage: {
      input_tokens: 0,
      output_tokens: 0,
      iterations: [{ type: "compaction", input_tokens: 7, cache_read_input_tokens: 3, output_tokens: 2 }],
    },
    expected: {
      inputTokens: 10,
      outputTokens: 2,
      totalTokens: 12,
      contextTokens: undefined,
      contextOutputTokens: undefined,
      windowScope: "multi-iteration",
    },
  },
  {
    name: "partially reported iterations preserve known totals and output-only final message",
    usage: {
      iterations: [
        { type: "compaction", input_tokens: 7, cache_creation_input_tokens: 2 },
        { type: "message", output_tokens: 3 },
      ],
    },
    expected: {
      inputTokens: 9,
      outputTokens: 3,
      totalTokens: 12,
      contextTokens: undefined,
      contextOutputTokens: 3,
      windowScope: "multi-iteration",
    },
  },
  {
    name: "multi-iteration final message with input only reports contextTokens without contextOutputTokens",
    usage: {
      iterations: [
        { type: "compaction", input_tokens: 50000, output_tokens: 1000 },
        { type: "message", input_tokens: 100, cache_read_input_tokens: 100, cache_creation_input_tokens: 10 },
      ],
    },
    expected: {
      inputTokens: 50210,
      outputTokens: 1000,
      totalTokens: 51210,
      contextTokens: 210,
      contextOutputTokens: undefined,
      windowScope: "multi-iteration",
    },
  },
  {
    name: "explicit single message iteration proves single-iteration window with same-window input and output",
    usage: {
      iterations: [
        {
          type: "message",
          input_tokens: 100,
          cache_read_input_tokens: 100,
          cache_creation_input_tokens: 10,
          output_tokens: 40,
        },
      ],
    },
    expected: {
      inputTokens: 210,
      outputTokens: 40,
      totalTokens: 250,
      contextTokens: 210,
      contextOutputTokens: 40,
      windowScope: "single-iteration",
    },
  },
  {
    name: "missing counters remain unknown rather than zero",
    usage: { iterations: [{ type: "message" }] },
    expected: {
      inputTokens: undefined,
      outputTokens: undefined,
      totalTokens: undefined,
      contextTokens: undefined,
      contextOutputTokens: undefined,
      windowScope: "single-iteration",
    },
  },
  {
    name: "plain single-turn request without iterations proves single-iteration window",
    usage: { input_tokens: 100, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 40 },
    expected: {
      inputTokens: 210,
      outputTokens: 40,
      totalTokens: 250,
      contextTokens: undefined,
      contextOutputTokens: undefined,
      windowScope: "single-iteration",
    },
  },
]) {
  testEffect(
    fixedResponse(
      sseEvents(
        { type: "message_start", message: { usage: fixture.usage } },
        { type: "message_delta", delta: { stop_reason: "end_turn" } },
        { type: "message_stop" },
      ),
    ),
  ).effect(fixture.name, () =>
    Effect.gen(function* () {
      const result = yield* LLMClient.generate(
        LLM.request({
          model: Anthropic.configure({ apiKey: "test" }).model("claude-opus-4-6"),
          prompt: "hello",
        }),
      )
      expect(result.usage).toMatchObject(fixture.expected)
    }),
  )
}

for (const model of [
  Anthropic.configure({ apiKey: "test" }).model("claude-opus-4-6"),
  GoogleVertexMessages.configure({ accessToken: "test", project: "test" }).model("claude-opus-4-6"),
]) {
  for (const summary of ["Summary of the conversation", null]) {
    const block = { type: "compaction", content: summary }
    testEffect(
      dynamicResponse(({ request, text, respond }) =>
        Effect.sync(() => {
          const body = JSON.parse(text)
          expect(request.headers["anthropic-beta"]).toBe(
            "existing-beta,interleaved-thinking-2025-05-14,compact-2026-01-12",
          )
          if (body.messages.length === 1) {
            expect(body.context_management.edits).toEqual([
              {
                type: "compact_20260112",
                trigger: { type: "input_tokens", value: 50000 },
                pause_after_compaction: true,
              },
            ])
          }
          if (body.messages.length > 1) {
            expect(body.messages[1].content).toEqual([block])
            expect(body.context_management).toBeUndefined()
          }
          return respond(
            sseEvents(
              { type: "message_start", message: { usage: { input_tokens: 50000, output_tokens: 0 } } },
              { type: "content_block_start", index: 0, content_block: { type: "compaction", content: null } },
              { type: "content_block_delta", index: 0, delta: { type: "compaction_delta", content: summary } },
              { type: "content_block_stop", index: 0 },
              {
                type: "message_delta",
                delta: { stop_reason: "compaction" },
                usage: {
                  input_tokens: 1000,
                  output_tokens: 5,
                  iterations: [
                    { type: "compaction", input_tokens: 50000, output_tokens: 1000, cache_read_input_tokens: 10 },
                    { type: "message", input_tokens: 1000, output_tokens: 5 },
                  ],
                },
              },
              { type: "message_stop" },
            ),
            { headers: { "content-type": "text/event-stream" } },
          )
        }),
      ),
    ).effect(
      `${model.provider} replays ${summary === null ? "failed" : "successful"} compaction with billing and context usage`,
      () =>
        Effect.gen(function* () {
          const request = LLM.request({
            model,
            prompt: "hello",
            http: { headers: { "anthropic-beta": "existing-beta" } },
            providerOptions: {
              contextManagement: {
                edits: [
                  {
                    type: "compact_20260112",
                    trigger: { type: "input_tokens", value: 50000 },
                    pauseAfterCompaction: true,
                  },
                ],
              },
            },
          })
          const first = yield* LLMClient.generate(request)
          expect(first.finishReason.raw).toBe("compaction")
          expect(first.message.content).toEqual([{ type: "compaction", provider: model.provider, text: summary }])
          expect(first.text).toBe("")
          expect(first.usage?.inputTokens).toBe(51010)
          expect(first.usage?.outputTokens).toBe(1005)
          expect(first.usage?.totalTokens).toBe(52015)
          expect(first.usage?.contextTokens).toBe(1000)
          expect(first.usage?.contextOutputTokens).toBe(5)
          expect(first.usage?.windowScope).toBe("multi-iteration")
          const codec = Schema.fromJsonString(Message)
          const message = Schema.decodeSync(codec)(Schema.encodeSync(codec)(first.message))
          yield* LLMClient.generate(
            LLMRequest.update(request, {
              providerOptions: {},
              messages: [...request.messages, message, Message.user("continue")],
            }),
          )
        }),
    )
  }
}

for (const events of [
  [{ type: "content_block_start", index: 0, content_block: { type: "compaction", content: 42 } }],
  [{ type: "content_block_delta", index: 0, delta: { type: "compaction_delta", content: "no start" } }],
  [
    { type: "content_block_start", index: 0, content_block: { type: "compaction", content: null } },
    { type: "message_stop" },
  ],
]) {
  testEffect(fixedResponse(sseEvents(...events))).effect(
    `rejects malformed compaction lifecycle: ${JSON.stringify(events)}`,
    () =>
      Effect.gen(function* () {
        const error = yield* LLMClient.generate(
          LLM.request({ model: Anthropic.configure({ apiKey: "test" }).model("claude-opus-4-6"), prompt: "hello" }),
        ).pipe(Effect.flip)
        expect(error.reason._tag).toBe("InvalidProviderOutput")
        expect(error.reason.http?.status).toBe(200)
      }),
  )
}

testEffect(
  fixedResponse(
    sseEvents(
      { type: "message_start", message: { usage: { input_tokens: 100, output_tokens: 0 } } },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 40 } },
      { type: "message_stop" },
    ),
  ),
).effect("omitted iterations with contextManagement enabled does not assume single-iteration window", () =>
  Effect.gen(function* () {
    const result = yield* LLMClient.generate(
      LLM.request({
        model: Anthropic.configure({ apiKey: "test" }).model("claude-opus-4-6"),
        prompt: "hello",
        providerOptions: {
          contextManagement: {
            edits: [{ type: "compact_20260112", trigger: { type: "input_tokens", value: 50000 } }],
          },
        },
      }),
    )
    expect(result.usage?.inputTokens).toBe(100)
    expect(result.usage?.outputTokens).toBe(40)
    expect(result.usage?.windowScope).toBeUndefined()
    expect(result.usage?.contextTokens).toBeUndefined()
    expect(result.usage?.contextOutputTokens).toBeUndefined()
  }),
)

testEffect(
  fixedResponse(
    sseEvents(
      { type: "message_start", message: { usage: { input_tokens: 0, output_tokens: 0 } } },
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: {
          output_tokens: 23,
          iterations: [
            { type: "compaction", input_tokens: 200, output_tokens: 20 },
            { type: "message", cache_read_input_tokens: 100, output_tokens: 3 },
          ],
        },
      },
      { type: "message_stop" },
    ),
  ),
).effect("multi-iteration message entry missing input_tokens does not fabricate complete contextTokens", () =>
  Effect.gen(function* () {
    const result = yield* LLMClient.generate(
      LLM.request({
        model: Anthropic.configure({ apiKey: "test" }).model("claude-opus-4-6"),
        prompt: "hello",
      }),
    )
    expect(result.usage?.windowScope).toBe("multi-iteration")
    expect(result.usage?.contextTokens).toBeUndefined()
    expect(result.usage?.contextOutputTokens).toBe(3)
    expect(result.usage?.cacheReadInputTokens).toBe(100)
  }),
)

testEffect(
  fixedResponse(
    sseEvents(
      {
        type: "response.output_item.added",
        output_index: 0,
        item: { type: "web_search_call", id: "ws_1", status: "in_progress" },
      },
      {
        type: "response.output_item.done",
        output_index: 0,
        item: { type: "web_search_call", id: "ws_1", status: "completed", action: { query: "omnixa" } },
      },
      {
        type: "response.output_item.added",
        output_index: 1,
        item: { type: "message", id: "msg_1", role: "assistant", content: [] },
      },
      { type: "response.output_text.delta", item_id: "msg_1", output_index: 1, delta: "Done" },
      {
        type: "response.completed",
        response: {
          id: "resp_ws_1",
          model: "gpt-5.4",
          // Terminal response.output omits the earlier web_search_call item; stream still saw a hosted tool.
          output: [
            { type: "message", id: "msg_1", role: "assistant", content: [{ type: "output_text", text: "Done" }] },
          ],
          usage: { input_tokens: 500, output_tokens: 40, total_tokens: 540 },
        },
      },
    ),
  ),
).effect(
  "OpenAI Responses hosted web_search_call observed in stream prevents single-iteration windowScope even when omitted from response.completed.output",
  () =>
    Effect.gen(function* () {
      const result = yield* LLMClient.generate(
        LLM.request({
          model: OpenAI.configure({ apiKey: "test" }).responses("gpt-5.4"),
          prompt: "search",
        }),
      )
      expect(result.usage?.inputTokens).toBe(500)
      expect(result.usage?.outputTokens).toBe(40)
      expect(result.usage?.windowScope).toBeUndefined()
    }),
)

testEffect(
  fixedResponse(
    sseEvents(
      { type: "message_start", message: { usage: { input_tokens: 50_000, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "compaction", content: null } },
      { type: "content_block_delta", index: 0, delta: { type: "compaction_delta", content: "compact summary" } },
      { type: "content_block_stop", index: 0 },
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: {
          output_tokens: 3,
          iterations: [{ type: "message", cache_read_input_tokens: 100, output_tokens: 3 }],
        },
      },
      { type: "message_stop" },
    ),
  ),
).effect(
  "observed compaction block with truncated 1-element iterations lacking input_tokens stays multi-iteration with unknown contextTokens",
  () =>
    Effect.gen(function* () {
      const result = yield* LLMClient.generate(
        LLM.request({
          model: Anthropic.configure({ apiKey: "test" }).model("claude-opus-4-6"),
          prompt: "hello",
        }),
      )
      expect(result.usage?.windowScope).toBe("multi-iteration")
      expect(result.usage?.contextTokens).toBeUndefined()
      expect(result.usage?.contextOutputTokens).toBe(3)
    }),
)

testEffect(
  fixedResponse(
    sseEvents(
      { type: "message_start", message: { usage: { input_tokens: 2_000, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "compaction", content: null } },
      { type: "content_block_delta", index: 0, delta: { type: "compaction_delta", content: "compact summary" } },
      { type: "content_block_stop", index: 0 },
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: {
          output_tokens: 5,
          iterations: [{ type: "message", input_tokens: 1_000, output_tokens: 5 }],
        },
      },
      { type: "message_stop" },
    ),
  ),
).effect(
  "observed compaction block with truncated 1-element final message reports 1000+5 multi-iteration window rather than merging message_start",
  () =>
    Effect.gen(function* () {
      const result = yield* LLMClient.generate(
        LLM.request({
          model: Anthropic.configure({ apiKey: "test" }).model("claude-opus-4-6"),
          prompt: "hello",
        }),
      )
      expect(result.usage?.windowScope).toBe("multi-iteration")
      expect(result.usage?.contextTokens).toBe(1_000)
      expect(result.usage?.contextOutputTokens).toBe(5)
    }),
)

testEffect(
  fixedResponse(
    sseEvents(
      {
        type: "message_start",
        message: {
          usage: {
            input_tokens: 50_000,
            output_tokens: 0,
            iterations: [{ type: "message", input_tokens: 50_000, output_tokens: 0 }],
          },
        },
      },
      { type: "content_block_start", index: 0, content_block: { type: "compaction", content: null } },
      { type: "content_block_delta", index: 0, delta: { type: "compaction_delta", content: "compact summary" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
      { type: "message_stop" },
    ),
  ),
).effect(
  "observed compaction block with final delta omitting iterations does not reuse pre-compaction single-iteration window",
  () =>
    Effect.gen(function* () {
      const result = yield* LLMClient.generate(
        LLM.request({
          model: Anthropic.configure({ apiKey: "test" }).model("claude-opus-4-6"),
          prompt: "hello",
        }),
      )
      expect(result.usage?.windowScope).toBe("multi-iteration")
      expect(result.usage?.contextTokens).toBeUndefined()
      expect(result.usage?.contextOutputTokens).toBeUndefined()
      expect(result.usage?.inputTokens).toBe(50_000)
      expect(result.usage?.outputTokens).toBe(5)
    }),
)

testEffect(
  fixedResponse(
    sseEvents(
      {
        type: "message_start",
        message: {
          usage: {
            input_tokens: 50_000,
            output_tokens: 0,
            iterations: [{ type: "message", input_tokens: 50_000, output_tokens: 0 }],
          },
        },
      },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
      { type: "message_stop" },
    ),
  ),
).effect("uncompacted stream with message_start single-iteration retains 50000+5 window", () =>
  Effect.gen(function* () {
    const result = yield* LLMClient.generate(
      LLM.request({
        model: Anthropic.configure({ apiKey: "test" }).model("claude-opus-4-6"),
        prompt: "hello",
      }),
    )
    expect(result.usage?.windowScope).toBe("single-iteration")
    expect(result.usage?.inputTokens).toBe(50_000)
    expect(result.usage?.outputTokens).toBe(5)
  }),
)

const measuredCompaction = { type: "compaction", input_tokens: 4000, cache_read_input_tokens: 400, output_tokens: 20 }
const measuredFinal = { type: "message", input_tokens: 600, cache_read_input_tokens: 100, output_tokens: 7 }
const shortenedOutputTail = { iterations: [{ type: "message", output_tokens: 7 }] }
const fullOutputTail = { iterations: [measuredCompaction, { type: "message", output_tokens: 7 }] }
for (const fixture of [
  ...[
    { output_tokens: 27 },
    shortenedOutputTail,
    fullOutputTail,
    { iterations: [measuredCompaction, { type: "message", input_tokens: 600, cache_read_input_tokens: 100 }] },
  ].map((tail) => ({ name: JSON.stringify(tail), tails: [tail] })),
  { name: "shortened list followed by full list", tails: [shortenedOutputTail, fullOutputTail] },
  {
    name: "non-cached input repeated without cache read",
    tails: [{ iterations: [measuredCompaction, { type: "message", input_tokens: 600 }] }],
  },
]) {
  testEffect(
    fixedResponse(
      sseEvents(
        { type: "message_start", message: { usage: { input_tokens: 4000, output_tokens: 0 } } },
        { type: "content_block_start", index: 0, content_block: { type: "compaction", content: null } },
        { type: "content_block_delta", index: 0, delta: { type: "compaction_delta", content: "checkpoint" } },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { iterations: [measuredCompaction, measuredFinal] },
        },
        ...fixture.tails.map((usage) => ({ type: "message_delta", delta: {}, usage })),
        { type: "message_stop" },
      ),
    ),
  ).effect(`preserves both measured final window components across a sparse usage tail: ${fixture.name}`, () =>
    Effect.gen(function* () {
      const result = yield* LLMClient.generate(
        LLM.request({ model: Anthropic.configure({ apiKey: "test" }).model("claude-opus-4-6"), prompt: "Continue" }),
      )
      expect(result.usage).toMatchObject({ windowScope: "multi-iteration", contextTokens: 700, contextOutputTokens: 7 })
    }),
  )
}
