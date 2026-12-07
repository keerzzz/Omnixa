import { expect } from "bun:test"
import { TestLLM } from "@omnixa/ai/testing"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { KBNote } from "@omnixa/schema/kb-note"
import { Schedule } from "@omnixa/schema/schedule"
import { SessionID } from "@omnixa/schema/session-id"
import { SessionMessage } from "@omnixa/schema/session-message"
import { Deferred, Effect, Layer, Schema, Stream } from "effect"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { pollWithTimeout, testEffect } from "../../core/test/lib/effect"
import { locationRefForRoute } from "../src/middleware/workspace-routing"
import { AssetHttpFixture } from "./fixture/asset-http"
import { quotedAnswer } from "./fixture/quoted-answer"

const it = testEffect(Layer.empty)
it.live(
  "a quoted KB line and its notebook origin resolve only for the owning answer",
  () =>
    Effect.gen(function* () {
      const f = yield* quotedAnswer({ watchFeed: true })
      const app = f.app
      const path = `/api/session/${f.session.id}/message/${f.answerID}/answer-source`
      const query = { userMessageID: f.userID, readMessageID: f.readID, callID: "desk-read", contentIndex: "0" }
      const open = Effect.fnUntraced(function* (fields: Record<string, string> = {}) {
        const res = yield* app.request(`${path}?${new URLSearchParams({ ...query, ...fields })}`)
        expect(res.status).toBe(200)
        expect(res.headers.get("cache-control")).toBe("no-store")
        return yield* Effect.promise(() => res.json())
      })
      expect(yield* open()).toEqual({ status: "listed", kinds: ["kb", "notebook"] })
      expect(yield* open({ kind: "kb" })).toEqual({ status: "available", title: "Desk guide", line: 3, text: f.quote })
      expect(yield* open({ kind: "notebook" })).toEqual({
        status: "available",
        title: "Trustee minutes",
        line: 2,
        text: f.original,
      })
      for (const fields of [
        { contentIndex: "1" },
        { callID: "invented" },
        { userMessageID: f.answerID },
        { readMessageID: f.answerID },
      ])
        expect(yield* open({ ...query, ...fields })).toEqual({ status: "unavailable" })
      const ordinary = JSON.stringify(f.messages)
      expect(ordinary).not.toContain(f.original)
      expect(ordinary).not.toContain(f.source.version.id)
      const identity = new URLSearchParams(query).toString()
      expect((yield* app.request(`${path}?${identity}`, { authenticated: false })).status).toBe(401)
      for (const address of [
        `/api/session/${f.session.id}/message/${f.answerID}`,
        `/api/experimental/session/${f.session.id}/export`,
      ]) {
        const response = yield* app.request(address)
        expect(response.status).toBe(200)
        const data = yield* Effect.promise(() => response.text())
        expect(data).toContain(f.quote)
        expect(data).not.toContain(f.original)
        expect(data).not.toContain(f.source.version.id)
      }
      const fork = yield* app.request(`/api/session/${f.session.id}/fork`, { body: { through: f.answerID } })
      expect(fork.status).toBe(200)
      const {
        data: { id: child },
      } = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.Struct({ id: SessionID }) }))(
        yield* Effect.promise(() => fork.json()),
      )
      const copied = yield* app.sessions.messages({ sessionID: child, order: "asc" })
      const first = copied.find((m) => m.type === "user"),
        last = copied.find(
          (m) => m.type === "assistant" && m.content.some((c) => c.type === "text" && c.text.includes(f.quote)),
        ),
        read = copied.find(
          (m) => m.type === "assistant" && m.content.some((c) => c.type === "tool" && c.name === "kb_read"),
        )
      if (!first || !last || !read) throw new Error("Expected a copied answer and its tool history")
      const copiedSource = yield* app.request(
        `/api/session/${child}/message/${last.id}/answer-source?${new URLSearchParams({ ...query, userMessageID: first.id, readMessageID: read.id })}`,
      )
      expect(yield* Effect.promise(() => copiedSource.json())).toEqual({ status: "unavailable" })
      const ordinaryPackets = f.packets.filter((packet) => !packet.includes("Create study flashcards"))
      expect(ordinaryPackets.length).toBeGreaterThanOrEqual(2)
      expect(ordinaryPackets.join("")).not.toContain(f.original)
      for (const scope of ["output", "full"] as const) {
        yield* app.share.share({ sourceSessionID: f.session.id, targetSessionID: child, scope, trigger: false })
      }
      const shared = yield* app.inbox.list(child)
      const copies = shared.filter((i) => i.type === "synthetic").map((i) => i.payload.text)
      expect(copies.some((t) => t.includes("[Shared output") && t.includes(f.quote))).toBe(true)
      expect(copies.some((t) => t.includes("[Shared history") && t.includes(f.quote))).toBe(true)
      expect(copies.join("")).not.toContain(f.original)
      expect(copies.join("")).not.toContain(f.source.version.id)
      const change = yield* app.request(`/kb/${f.noteID}`, { method: "POST", body: { title: "Renamed guide" } })
      expect(change.status).toBe(200)
      expect(
        (yield* app.request("/kb", { body: { scope: "global", title: "Desk guide", content: "Replacement" } })).status,
      ).toBe(200)
      expect(yield* open({ kind: "kb" })).toMatchObject({ title: "Renamed guide", text: f.quote })
      expect(
        (yield* app.request(`/notebook/${f.book.id}/sources/${f.source.source.id}/remove`, { body: {} })).status,
      ).toBe(200)
      expect(yield* open({ kind: "notebook" })).toEqual({ status: "deleted" })
      expect(yield* open({ kind: "kb" })).toMatchObject({ status: "available", text: f.quote })
      expect(
        (yield* app.request(`/kb/${f.noteID}`, { method: "POST", body: { content: "The fare changed." } })).status,
      ).toBe(200)
      expect(yield* open({ kind: "kb" })).toEqual({ status: "changed" })
      const feeds = yield* f.finishFeeds()
      expect(feeds).toHaveLength(2)
      for (const feed of feeds) {
        expect(feed).toContain(f.session.id)
        expect(feed).toContain(f.quote)
        expect(feed).not.toContain(f.original)
        expect(feed).not.toContain(f.source.version.id)
      }
    }),
  20_000,
)

it.live(
  "a new read only cites the edited KB; an incidental short substring cannot open a passage",
  () =>
    Effect.gen(function* () {
      const f = yield* quotedAnswer()
      const update = Effect.fnUntraced(function* (line: string) {
        const response = yield* f.app.request(`/kb/${f.noteID}`, {
          body: { content: `A different question?\n\n${line}` },
        })
        expect(response.status).toBe(200)
        const batch = yield* f.ask()
        const query = new URLSearchParams({
          userMessageID: batch.userID,
          readMessageID: batch.readID,
          callID: "desk-read",
          contentIndex: "0",
        })
        const path = `/api/session/${f.session.id}/message/${batch.answerID}/answer-source?${query}`
        const listed = yield* f.app.request(path)
        expect(listed.status).toBe(200)
        return {
          path,
          view: yield* Effect.promise(() => listed.json()),
          answer: batch.messages.find((m) => m.id === batch.answerID),
        }
      })
      const edited = yield* update(f.quote)
      expect(edited.view).toEqual({ status: "listed", kinds: ["kb"] })
      const notebook = yield* f.app.request(edited.path + "&kind=notebook")
      expect(yield* Effect.promise(() => notebook.json())).toEqual({ status: "unavailable" })
      const incidental = yield* update("no")
      expect(incidental.answer).toMatchObject({ content: [{ type: "text", text: "notebook" }] })
      expect(incidental.view).toEqual({ status: "unavailable" })
    }),
  20_000,
)

for (const mixed of ["parallel", "sequential"] as const)
  it.live(
    `script and independent KB quotes bind separately across ${mixed} reads; indistinguishable reads cannot claim either source`,
    () =>
      Effect.gen(function* () {
        const f = yield* quotedAnswer({ mixed })
        if (!f.independent) throw new Error("Expected an independent personal KB entry")
        expect(new Set(f.readIDs.values()).size).toBe(mixed === "sequential" ? 2 : 1)
        const lookup = Effect.fnUntraced(function* (
          batch: Pick<typeof f, "readIDs" | "answerID" | "userID">,
          callID: string,
          kind?: string,
          messageID = batch.readIDs.get(callID),
        ) {
          if (!messageID) throw new Error(`Missing real read: ${callID}`)
          const query = new URLSearchParams({
            userMessageID: batch.userID,
            readMessageID: messageID,
            callID,
            contentIndex: "0",
            ...(kind ? { kind } : {}),
          })
          const response = yield* f.app.request(
            `/api/session/${f.session.id}/message/${batch.answerID}/answer-source?${query}`,
          )
          expect(response.status).toBe(200)
          expect(response.headers.get("cache-control")).toBe("no-store")
          return yield* Effect.promise(() => response.json())
        })
        expect(f.messages.find((m) => m.id === f.answerID)).toMatchObject({
          content: [{ type: "text", text: `For visitors: “${f.entrance}” Then: “${f.quote}”` }],
        })
        expect(yield* lookup(f, "entrance-read")).toEqual({ status: "listed", kinds: ["kb"] })
        expect(yield* lookup(f, "entrance-read", "kb")).toEqual({
          status: "available",
          title: "Entrance instructions",
          line: 3,
          text: f.entrance,
        })
        expect(yield* lookup(f, "entrance-read", "notebook")).toEqual({ status: "unavailable" })
        expect(yield* lookup(f, "desk-read", "notebook")).toEqual({
          status: "available",
          title: "Trustee minutes",
          line: 2,
          text: f.original,
        })
        if (mixed === "sequential")
          expect(yield* lookup(f, "entrance-read", "kb", f.readID)).toEqual({ status: "unavailable" })
        const changed = yield* f.app.request(`/kb/${f.independent.id}`, {
          body: { content: `Different document\n\n  ${f.quote}` },
        })
        expect(changed.status).toBe(200)
        const duplicate = yield* f.ask()
        expect(duplicate.messages.find((m) => m.id === duplicate.answerID)).toMatchObject({
          content: [{ type: "text", text: `For visitors: “${f.quote}” Then: “${f.quote}”` }],
        })
        for (const id of ["entrance-read", "desk-read"]) {
          expect(yield* lookup(duplicate, id)).toEqual({ status: "unavailable" })
          expect(yield* lookup(duplicate, id, "kb")).toEqual({ status: "unavailable" })
          expect(yield* lookup(duplicate, id, "notebook")).toEqual({ status: "unavailable" })
        }
        expect(yield* lookup(f, "desk-read", "notebook")).toMatchObject({ status: "available", text: f.original })
      }),
    20_000,
  )

it.live(
  "firing a due reminder mid-step between kb_read and answer does not add SessionMessage rows, trigger extra LLM calls, or invalidate answerSource citations",
  () =>
    Effect.gen(function* () {
      const model = Model.Ref.make({ id: Model.ID.make("mid-step-fixture"), providerID: Provider.ID.make("test") })
      const app = yield* AssetHttpFixture.setup({
        prefix: "omnixa-midstep-reminder-",
        assetDirectory: ".omnixa",
        files: [],
        model,
      })
      yield* useOfflineCatalog([
        {
          info: Provider.Info.make({
            ...Provider.Info.empty(model.providerID),
            activation: "enabled",
            package: "@omnixa/ai/providers/openai/responses",
          }),
          models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
        },
      ]).pipe(Effect.provideContext(app.local))

      const quote = "Saturday admission is free."
      const createdNoteRes = yield* app.request("/kb", {
        body: {
          title: "Desk guide",
          content: `Hours: 10am-5pm\n${quote}\nEast entrance only.`,
          scope: "global",
        },
      })
      expect(createdNoteRes.status).toBe(200)
      const note = Schema.decodeUnknownSync(KBNote.Note)(yield* Effect.promise(() => createdNoteRes.json()))

      const session = yield* app.sessions.create({
        title: "Visitor question",
        mode: "assistant",
        location: locationRefForRoute({ directory: app.directory }),
        model,
      })

      const createdRuleRes = yield* app.request("/schedule/rule", {
        body: {
          sessionID: session.id,
          kind: "reminder",
          content: "MID_STEP_REMINDER_PAYLOAD",
          dueAt: Date.now() + 300_000,
          timezone: "UTC",
        },
      })
      expect(createdRuleRes.status).toBe(200)
      const rule = Schema.decodeUnknownSync(Schedule.Rule)(yield* Effect.promise(() => createdRuleRes.json()))

      const step2Entered = yield* Deferred.make<void>()
      const releaseAnswer = yield* Deferred.make<void>()

      yield* app.llm.push(
        TestLLM.tool("desk-read", "kb_read", { id: note.id, line: 2 }),
        Stream.unwrap(
          Effect.gen(function* () {
            yield* Deferred.succeed(step2Entered, undefined)
            yield* Deferred.await(releaseAnswer)
            return Stream.fromIterable(TestLLM.text(`For visitors: “${quote}”`, "mid-step-answer"))
          }),
        ),
      )

      const userID = SessionMessage.ID.create()
      yield* app.sessions.prompt({
        sessionID: session.id,
        id: userID,
        text: "Quote line 2 of the desk guide.",
        resume: true,
      })

      // Wait until kb_read has completed and step 2 has started, then fire & settle the reminder!
      yield* Deferred.await(step2Entered)
      const runRes = yield* app.request(`/schedule/rule/${rule.id}/run`, {
        body: { expectedRevision: rule.revision },
      })
      expect(runRes.status).toBe(200)
      yield* pollWithTimeout(
        Effect.gen(function* () {
          const inboxRes = yield* app.request(`/delivery/${session.id}`)
          const deliveries = Schema.decodeUnknownSync(Schema.Array(Schedule.Delivery))(
            yield* Effect.promise(() => inboxRes.json()),
          )
          return deliveries.find((d) => d.content === "MID_STEP_REMINDER_PAYLOAD")
        }),
        "Mid-step reminder delivery did not settle",
      )

      yield* Deferred.succeed(releaseAnswer, undefined)
      yield* app.sessions.wait(session.id)

      const llmRequests = yield* app.llm.requests()
      expect(llmRequests).toHaveLength(2)
      expect(JSON.stringify(llmRequests)).not.toContain("MID_STEP_REMINDER_PAYLOAD")

      const messages = yield* app.sessions.messages({ sessionID: session.id, order: "asc" })
      expect(messages.some((m) => m.type === "synthetic")).toBe(false)
      expect(JSON.stringify(messages)).not.toContain("MID_STEP_REMINDER_PAYLOAD")

      const assistantMessages = messages.filter(
        (m): m is Extract<(typeof messages)[number], { type: "assistant" }> => m.type === "assistant",
      )
      expect(assistantMessages).toHaveLength(2)
      const [firstAssistant, secondAssistant] = assistantMessages
      if (!firstAssistant || !secondAssistant) throw new Error("Expected two assistant messages")
      const readID = firstAssistant.id
      const answerID = secondAssistant.id

      const inboxRes = yield* app.request(`/delivery/${session.id}`)
      const deliveries = Schema.decodeUnknownSync(Schema.Array(Schedule.Delivery))(
        yield* Effect.promise(() => inboxRes.json()),
      )
      expect(deliveries.some((d) => d.content === "MID_STEP_REMINDER_PAYLOAD" && !d.isRead)).toBe(true)

      const query = new URLSearchParams({
        userMessageID: userID,
        readMessageID: readID,
        callID: "desk-read",
        contentIndex: "0",
      })
      const base = `/api/session/${session.id}/message/${answerID}/answer-source?${query}`
      const listed = yield* app.request(base)
      expect(yield* Effect.promise(() => listed.json())).toEqual({ status: "listed", kinds: ["kb"] })
      const kbOpen = yield* app.request(`${base}&kind=kb`)
      expect(yield* Effect.promise(() => kbOpen.json())).toEqual({
        status: "available",
        title: "Desk guide",
        line: 2,
        text: quote,
      })
    }),
  20_000,
)
