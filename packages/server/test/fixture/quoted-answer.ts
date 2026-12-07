import { Effect, Fiber, Schema } from "effect"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { KBNote } from "@omnixa/schema/kb-note"
import { Notebook } from "@omnixa/schema/notebook"
import { SessionMessage } from "@omnixa/schema/session-message"
import { locationRefForRoute } from "../../src/middleware/workspace-routing"
import { AssetHttpFixture } from "./asset-http"

const packet = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      messages: Schema.Array(
        Schema.Struct({
          role: Schema.String,
          content: Schema.optional(Schema.Unknown),
          tool_call_id: Schema.optional(Schema.String),
        }),
      ),
    }),
  ),
)

/** Synthetic text at the provider boundary; notebook, promotion, tool execution and messages are real. */
export const quotedAnswer = Effect.fnUntraced(function* (
  options: { watchFeed?: boolean; mixed?: "parallel" | "sequential" } = {},
) {
  const original = "The trustees voted to waive the public admission fee on Saturday."
  const quote = "Saturday admission is free."
  const question = options.mixed
    ? "Quote the entrance instructions and the Saturday line from the visitor script."
    : "CITE_VISITOR_LINE: Quote the third line of the desk guide."
  const packets: string[] = []
  const entrance = "Use the east entrance."
  const tools: { callID: string; noteID: string }[] = []
  const receiver = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
          const body = await request.text()
          packets.push(body)
          const messages = packet(body).messages
          const last = messages.at(-1)
          const system = messages[0]?.content
          const results = messages
            .slice(messages.findLastIndex((m) => m.role === "user") + 1)
            .filter((m) => m.role === "tool")
          const pending = tools.filter((tool) => !results.some((m) => m.tool_call_id === tool.callID))
          const reading =
            body.includes(question) && pending.length > 0 && (last?.role === "user" || last?.role === "tool")
          const calls = (options.mixed === "sequential" ? pending.slice(0, 1) : pending).map((tool, index) => ({
            index,
            id: tool.callID,
            type: "function",
            function: { name: "kb_read", arguments: JSON.stringify({ id: tool.noteID, line: 3 }) },
          }))
          const quotes = tools.toReversed().flatMap((tool) => {
            const value = results.find((m) => m.role === "tool" && m.tool_call_id === tool.callID)?.content
            return typeof value === "string" ? [value.trim()] : []
          })
          const text =
            typeof system === "string" && system.includes("Write a spoken audio overview script")
              ? JSON.stringify([
                  { speaker: "A", text: "Doors open at ten.", passage: 1 },
                  { speaker: "B", text: quote, passage: 2 },
                ])
              : typeof system === "string" && system.includes("Create study flashcards")
                ? JSON.stringify([{ front: "What does a ticket cost?", back: quote, passage: 2 }])
                : quotes[0] === "no"
                  ? "notebook"
                  : `For visitors: ${quotes.map((value) => `“${value}”`).join(" Then: ")}`
          const frames = [
            {
              index: 0,
              delta: reading ? { role: "assistant", tool_calls: calls } : { role: "assistant", content: text },
              finish_reason: null,
            },
            { index: 0, delta: {}, finish_reason: reading ? "tool_calls" : "stop" },
          ]
          return new Response(
            frames
              .map((choice) => `data: ${JSON.stringify({ id: "test", model: "local", choices: [choice] })}\n\n`)
              .join("") + "data: [DONE]\n\n",
            { headers: { "content-type": "text/event-stream" } },
          )
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )
  const model = Model.Ref.make({ id: Model.ID.make("local"), providerID: Provider.ID.make("desk") })
  const app = yield* AssetHttpFixture.setup({
    prefix: "pa6-sources-",
    assetDirectory: ".omnixa",
    model,
    loopbackPort: Number(receiver.url.port),
    files: [
      {
        relativePath: "omnixa.jsonc",
        content: JSON.stringify({
          model: "desk/local",
          providers: {
            desk: {
              package: "@omnixa/ai/providers/openai-compatible",
              settings: { baseURL: `${receiver.url.origin}/v1` },
              models: { local: { modelID: "local" } },
            },
          },
        }),
      },
    ],
  })
  const json = Effect.fnUntraced(function* (path: string, body?: unknown) {
    const res = yield* app.request(path, { body })
    if (res.status !== 200) throw new Error(`${path}: ${res.status} ${yield* Effect.promise(() => res.text())}`)
    return yield* Effect.promise(() => res.json())
  })
  const book = Schema.decodeUnknownSync(Notebook.Info)(yield* json("/notebook", { title: "Meeting notebook" }))
  const base = `/notebook/${book.id}`
  const source = Schema.decodeUnknownSync(Notebook.SourceDetail)(
    yield* json(`${base}/sources`, { title: "Trustee minutes", content: `Opens at ten.\n\n${original}` }),
  )
  const run = Schema.decodeUnknownSync(Notebook.ResearchRun)(
    yield* json(`${base}/studio`, {
      intentID: options.mixed ? "script" : "flashcards",
      format: options.mixed ? "audio_script" : "flashcards",
      prompt: "Visitor guide",
      segmentIDs: source.version.segments.map((s) => s.id),
    }),
  )
  yield* app.sessions.wait(run.sessionID)
  const artifact = Schema.decodeUnknownSync(Notebook.StudioArtifact)(
    yield* json(`${base}/runs/${run.id}/save`, { title: options.mixed ? "Desk script" : "Desk cards" }),
  )
  const copy = { sourceKind: "artifact", sourceID: artifact.id, title: "Desk guide", scope: "global" }
  const preview = Schema.decodeUnknownSync(Notebook.PromotePreview)(yield* json(`${base}/promote/preview`, copy))
  const promoted = Schema.decodeUnknownSync(Notebook.PromoteResult)(
    yield* json(`${base}/promote`, { ...copy, intentID: "save-to-kb", expectedRevision: preview.revision }),
  )
  tools.push({ callID: "desk-read", noteID: promoted.kbNoteID })
  const independent = options.mixed
    ? Schema.decodeUnknownSync(KBNote.Note)(
        yield* json("/kb", {
          scope: "global",
          title: "Entrance instructions",
          content: `Visitor access\n\n${entrance}`,
        }),
      )
    : undefined
  if (independent) tools.push({ callID: "entrance-read", noteID: independent.id })
  const stop = `End of source checks ${SessionMessage.ID.create()}`
  const observers = yield* Effect.forEach(options.watchFeed ? [0, 1] : [], () =>
    Effect.gen(function* () {
      const response = yield* app.request("/api/event")
      if (response.status !== 200 || !response.body) throw new Error("Missing authenticated event stream")
      const body = response.body
      const reader = yield* Effect.acquireRelease(
        Effect.sync(() => body.getReader()),
        (r) => Effect.promise(() => r.cancel()),
      )
      const decode = new TextDecoder()
      const hello = yield* Effect.promise(() => reader.read()).pipe(Effect.timeout("5 seconds"))
      if (!decode.decode(hello.value).includes("server.connected")) throw new Error("Missing event stream handshake")
      return yield* Effect.promise(async () => {
        let frames = ""
        while (!frames.includes(stop)) {
          const chunk = await reader.read()
          if (chunk.done) throw new Error("Event stream ended before the barrier")
          frames += decode.decode(chunk.value, { stream: true })
        }
        return frames
      }).pipe(Effect.forkScoped)
    }),
  )
  const finishFeeds = Effect.fnUntraced(function* () {
    yield* app.sessions.create({
      title: stop,
      mode: "assistant",
      location: locationRefForRoute({ directory: app.directory }),
      model,
    })
    return yield* Effect.forEach(observers, (fiber) => Fiber.join(fiber).pipe(Effect.timeout("5 seconds")))
  })
  const session = yield* app.sessions.create({
    title: "Visitor question",
    mode: "assistant",
    location: locationRefForRoute({ directory: app.directory }),
    model,
    permissions: [
      { action: "kb_read", resource: "*", effect: "allow" },
      { action: "doom_loop", resource: "kb_read", effect: "allow" },
    ],
  })
  const ask = Effect.fnUntraced(function* () {
    const userID = SessionMessage.ID.create()
    yield* app.sessions.prompt({
      sessionID: session.id,
      id: userID,
      text: question,
      resume: true,
    })
    yield* app.sessions.wait(session.id)
    const messages = yield* app.sessions.messages({ sessionID: session.id, order: "asc" })
    const batch = messages.slice(messages.findIndex((message) => message.id === userID) + 1)
    const readIDs = new Map(
      batch.flatMap((m) =>
        m.type === "assistant"
          ? m.content.flatMap((c) =>
              c.type === "tool" && c.name === "kb_read" && c.state.status === "completed"
                ? [[c.id, m.id] as const]
                : [],
            )
          : [],
      ),
    )
    const readID = readIDs.get("desk-read")
    const answer = batch.find((m) => m.type === "assistant" && m.content.some((c) => c.type === "text"))
    if (!readID || !answer) throw new Error(`Missing actual read/answer: ${JSON.stringify(batch).slice(-3500)}`)
    return { userID, readID, readIDs, answerID: answer.id, messages }
  })
  return {
    app,
    session,
    ask,
    ...(yield* ask()),
    source,
    book,
    noteID: promoted.kbNoteID,
    quote: options.mixed ? `Speaker B: ${quote}` : quote,
    independent,
    entrance,
    original,
    packets,
    finishFeeds,
  }
})
