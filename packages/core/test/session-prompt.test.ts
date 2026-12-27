import { describe, expect } from "bun:test"
import type { FileSystem } from "@omnixa/core/filesystem"
import { Cause, Context, DateTime, Deferred, Effect, Exit, Fiber, Layer, LayerMap, Schema, Stream } from "effect"
import path from "path"
import { pathToFileURL } from "url"
import { eq } from "drizzle-orm"
import { Database } from "@omnixa/core/database/database"
import { Agent } from "@omnixa/core/agent"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import { Bus } from "@omnixa/core/bus"
import { EventTable } from "@omnixa/core/event/sql"
import { Location } from "@omnixa/schema/location"
import { SessionEvent } from "@omnixa/core/session/event"
import { Model } from "@omnixa/core/model"
import { Integration } from "@omnixa/core/integration"
import { Instance } from "@omnixa/core/instance/service"
import { make } from "@omnixa/core/session/session"
import { Provider } from "@omnixa/core/provider"
import { FSUtil } from "@omnixa/util/fs-util"
import { SessionComposition } from "@omnixa/core/session/composition"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionProjector } from "@omnixa/core/session/projector"
import { SessionExecution } from "@omnixa/core/session/execution"
import { SessionInbox } from "@omnixa/core/session/inbox"
import { SessionInboxTable, SessionMessageTable, SessionTable } from "@omnixa/core/session/sql"
import { SessionStore } from "@omnixa/core/session/store"
import { LocationServiceMap } from "@omnixa/core/location-service-map"
import type { LocationServices } from "@omnixa/core/location-services"
import { Image } from "@omnixa/core/image"
import { Plugin } from "@omnixa/core/plugin"
import { PluginHooks } from "@omnixa/core/plugin/hooks"
import { Snapshot } from "@omnixa/core/snapshot"
import { Skill } from "@omnixa/core/skill"
import { tmpdirScoped } from "./fixture/tmpdir"
import { awaitWithTimeout, testEffect } from "./lib/effect"

const executionCalls: Session.ID[] = []
const interruptCalls: Session.ID[] = []
const interruptContinuations: Array<boolean | undefined> = []
const wakeCalls: Session.ID[] = []
const activeSessions = new Set<Session.ID>()
const execution = Layer.succeed(
  SessionExecution.Service,
  SessionExecution.Service.of({
    active: Effect.sync(() => new Set(activeSessions)),
    isActive: (sessionID) => Effect.sync(() => activeSessions.has(sessionID)),
    resume: (sessionID) =>
      Effect.sync(() => {
        executionCalls.push(sessionID)
      }),
    interrupt: (sessionID, options) =>
      Effect.sync(() => {
        interruptCalls.push(sessionID)
        interruptContinuations.push(options?.resume)
        return activeSessions.delete(sessionID)
      }),
    wake: (sessionID) =>
      Effect.sync(() => {
        wakeCalls.push(sessionID)
      }),
    awaitIdle: () => Effect.void,
  }),
)
const locations = makeGlobalNode({
  service: LocationServiceMap.Service,
  layer: Layer.effect(
    LocationServiceMap.Service,
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      return yield* LayerMap.make(
        (_ref: Location.Ref) =>
          // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
          Layer.mergeAll(
            LayerNode.compile(LayerNode.group([PluginHooks.node, Skill.node]), {
              replacements: [Bus.node.replace(Layer.succeed(Bus.Service, bus))],
            }),
            Layer.mock(Image.Service, {
              normalize: (_resource, content) =>
                Effect.succeed(content.content.length > 5 * 1024 * 1024 ? { ...content, content: "AA==" } : content),
            }),
            Layer.mock(Snapshot.Service, {
              capture: () => Effect.undefined,
              restore: () => Effect.void,
            }),
            Layer.mock(Plugin.Service, { awaitActivation: Effect.void }),
            Layer.mock(Model.Service, {
              revision: () => 0,
              selection: () => Effect.undefined,
            }),
          ).pipe(Layer.fresh) as unknown as Layer.Layer<LocationServices, FileSystem.DirectoryNotFoundError>,
      )
    }),
  ),
  deps: [Bus.node],
})
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      SessionProjector.node,
      SessionStore.node,
      Session.node,
      Instance.node,
      SessionInbox.node,
      SessionComposition.node,
      FSUtil.node,
      SessionExecution.node,
      LocationServiceMap.node,
    ]),
    [
      Bus.node.replace(Bus.configured({ persist: true })),
      SessionExecution.node.replace(execution),
      LocationServiceMap.node.replace(locations),
    ],
  ),
)
const sessionID = Session.ID.make("ses_prompt_test")
const messageID = SessionMessage.ID.create()

const setup = Effect.gen(function* () {
  const { db } = yield* Database.Service
  yield* db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  yield* db
    .insert(SessionTable)
    .values({
      id: sessionID,
      project_id: Project.ID.global,
      slug: "test",
      directory: "/project",
      title: "test",
      version: "test",
    })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
})

const admitted = (id: SessionMessage.ID) => Database.Service.use(({ db }) => SessionInbox.find(db, id))
const admittedCount = Database.Service.use(({ db }) =>
  db
    .select()
    .from(SessionInboxTable)
    .all()
    .pipe(
      Effect.orDie,
      Effect.map((rows) => rows.length),
    ),
)
const eventCount = (type: string) =>
  Database.Service.use(({ db }) =>
    db
      .select()
      .from(EventTable)
      .where(eq(EventTable.type, type))
      .all()
      .pipe(
        Effect.orDie,
        Effect.map((rows) => rows.length),
      ),
  )

const encodeMessage = Schema.encodeSync(SessionMessage.Info)
const assistantRow = (id: SessionMessage.ID, seq: number) => {
  const {
    id: _,
    type,
    ...data
  } = encodeMessage(
    SessionMessage.Assistant.make({
      id,
      type: "assistant",
      agent: Agent.ID.make("build"),
      model: { id: Model.ID.make("model"), providerID: Provider.ID.make("provider") },
      content: [],
      time: { created: DateTime.makeUnsafe(0) },
    }),
  )
  return { id, session_id: sessionID, type, seq, time_created: 0, data }
}

describe("Session.prompt", () => {
  it.effect("exposes the execution registry", () =>
    Effect.gen(function* () {
      const session = yield* Session.Service
      activeSessions.add(sessionID)
      expect(Array.from(yield* session.active)).toEqual([sessionID])
    }).pipe(Effect.ensuring(Effect.sync(() => activeSessions.clear()))),
  )

  it.effect("delegates execution continuation through SessionExecution", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      executionCalls.length = 0
      wakeCalls.length = 0
      yield* session.resume(sessionID)
      expect(executionCalls).toEqual([sessionID])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("delegates process-local interruption through SessionExecution", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      interruptCalls.length = 0
      wakeCalls.length = 0

      expect(yield* session.interrupt(sessionID)).toBeFalse()
      expect(interruptCalls).toEqual([sessionID])
      expect(wakeCalls).toEqual([])
      expect(yield* session.messages({ sessionID })).toEqual([])
    }),
  )

  it.effect("forwards interrupt continuation policy", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      interruptCalls.length = 0
      interruptContinuations.length = 0
      wakeCalls.length = 0

      yield* session.interrupt(sessionID, { resume: true })

      expect(interruptCalls).toEqual([sessionID])
      expect(interruptContinuations).toEqual([true])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("delegates interruption without requiring a recorded Session", () =>
    Effect.gen(function* () {
      const session = yield* Session.Service
      interruptCalls.length = 0

      yield* session.interrupt(Session.ID.make("ses_missing"))
      expect(interruptCalls).toEqual([Session.ID.make("ses_missing")])
    }),
  )

  it.effect("admits hidden context with the question and attachments as one durable input", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service
      const input = {
        sessionID,
        id: messageID,
        text: "Explain the selected code and image",
        context: ["<system-reminder>Selected code</system-reminder>"],
        files: [
          { uri: "data:text/plain;base64,aGVsbG8=", name: "notes.txt" },
          {
            uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            name: "image.png",
          },
        ],
        metadata: { context: ["Metadata cannot replace typed context"] },
        resume: false,
      }
      const first = yield* session.prompt(input)
      const retry = yield* session.prompt({ ...input, text: "Changed question", context: ["Changed selection"] })
      expect(retry).toEqual(first)
      expect(first.payload).toMatchObject({
        text: input.text,
        context: input.context,
        files: [
          { data: "aGVsbG8=", mime: "text/plain", name: "notes.txt" },
          {
            data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            mime: "image/png",
            name: "image.png",
          },
        ],
      })
      expect(yield* admittedCount).toBe(1)
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxEnqueued.type, 1))).toBe(1)
      expect(yield* session.messages({ sessionID })).toEqual([])

      yield* SessionInbox.promote(db, bus, sessionID, "steer")
      yield* db.delete(EventTable).where(eq(EventTable.aggregate_id, sessionID)).run().pipe(Effect.orDie)
      const promotedRetry = yield* session.prompt({ ...input, context: ["Another selection"] })
      expect(promotedRetry.payload).toEqual(first.payload)
      expect(yield* admittedCount).toBe(0)
      expect(yield* session.messages({ sessionID })).toMatchObject([
        {
          id: messageID,
          type: "user",
          text: input.text,
          context: input.context,
          files: first.payload.files?.map((file) => ({ data: file.data, mime: file.mime, name: file.name })),
        },
      ])
    }),
  )

  it.effect("rejects the entire question and hidden context when attachment preparation fails", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const failed = yield* session
        .prompt({
          sessionID,
          text: "Explain the selection",
          context: ["Selected code"],
          files: [{ uri: "https://invalid.example/attachment.txt" }],
          resume: false,
        })
        .pipe(Effect.exit)
      expect(failed._tag).toBe("Failure")
      expect(yield* admittedCount).toBe(0)
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxEnqueued.type, 1))).toBe(0)
      expect(yield* session.messages({ sessionID })).toEqual([])
    }),
  )

  it.effect("durably admits one user message before transcript promotion", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service

      const message = yield* session.prompt({
        sessionID,
        text: "Fix the failing tests",
        resume: false,
      })

      expect(message.payload.text).toBe("Fix the failing tests")
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* admitted(message.id)).toMatchObject({
        id: message.id,
        sessionID,
        type: "user",
        payload: { text: "Fix the failing tests" },
        delivery: "steer",
      })
    }),
  )

  it.effect("commits a staged revert before admitting a new prompt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service

      const boundary = yield* session.prompt({
        sessionID,
        text: "boundary",
        resume: false,
      })
      yield* SessionInbox.promote(db, bus, sessionID, "steer")
      const stale = SessionMessage.ID.make("msg_stale_assistant")
      yield* db.insert(SessionMessageTable).values(assistantRow(stale, 100)).run().pipe(Effect.orDie)
      yield* bus.publish(SessionEvent.RevertEvent.Staged, {
        sessionID,
        revert: { messageID: boundary.id, files: [] },
      })
      expect((yield* session.get(sessionID)).revert?.messageID).toBe(boundary.id)

      yield* session.prompt({ sessionID, text: "after revert", resume: false })

      expect((yield* session.get(sessionID)).revert).toBeUndefined()
      expect(
        (yield* db.select({ id: SessionMessageTable.id }).from(SessionMessageTable).all().pipe(Effect.orDie)).map(
          (row) => row.id,
        ),
      ).not.toContainAnyValues([boundary.id, stale])
      expect(yield* SessionInbox.find(db, boundary.id)).toBeUndefined()
    }),
  )

  it.effect("holds synthetic input behind a staged revert and discards it when committed", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service
      const boundary = yield* session.prompt({
        sessionID,
        text: "boundary",
        resume: false,
      })
      yield* SessionInbox.promote(db, bus, sessionID, "steer")
      yield* bus.publish(SessionEvent.RevertEvent.Staged, {
        sessionID,
        revert: { messageID: boundary.id, files: [] },
      })
      wakeCalls.length = 0

      const completion = yield* session.synthetic({ sessionID, text: "stale completion" })

      expect(wakeCalls).toEqual([])
      expect(yield* SessionInbox.find(db, completion.id)).toMatchObject({ type: "synthetic" })

      yield* session.revert.commit(sessionID)

      expect(yield* SessionInbox.find(db, completion.id)).toBeUndefined()
    }),
  )

  it.effect("resolves attachment MIME before admission", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const uri =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

      const message = yield* session.prompt({
        sessionID,
        text: "Inspect this image",
        files: [{ uri, name: "image.png", mention: { start: 8, end: 17, text: "[Image 1]" } }],
        resume: false,
      })

      expect(message.payload.files).toEqual([
        {
          data: uri.slice(uri.indexOf(",") + 1),
          mime: "image/png",
          source: { type: "inline" },
          name: "image.png",
          mention: { start: 8, end: 17, text: "[Image 1]" },
        },
      ])
      const stored = yield* admitted(message.id)
      expect(stored?.type).toBe("user")
      if (stored?.type === "user") expect(stored.payload.files).toEqual(message.payload.files)
    }),
  )

  it.effect("materializes selected source file content", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const directory = import.meta.dir
      const source = path.join(directory, "session-prompt.test.ts")
      const sourceUri = pathToFileURL(source)
      sourceUri.searchParams.set("start", "1")
      sourceUri.searchParams.set("end", "1")

      const message = yield* session.prompt({
        sessionID,
        text: "Inspect this",
        files: [{ uri: sourceUri.href, name: "main.ts" }],
        resume: false,
      })

      expect(message.payload.files).toHaveLength(1)
      expect(message.payload.files?.[0]).toMatchObject({
        mime: "text/plain",
        source: { type: "uri", uri: sourceUri.href },
        name: "main.ts",
      })
      expect(
        Buffer.from(message.payload.files?.[0]?.data ?? "", "base64")
          .toString("utf8")
          .replace(/\r$/, ""),
      ).toBe('import { describe, expect } from "bun:test"')
    }),
  )

  it.effect("materializes directories as directory attachments", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const uri = pathToFileURL(import.meta.dir).href

      const message = yield* session.prompt({
        sessionID,
        text: "Inspect this",
        files: [{ uri, name: "source" }],
        resume: false,
      })

      expect(message.payload.files).toHaveLength(1)
      expect(message.payload.files?.[0]).toMatchObject({
        mime: "application/x-directory",
        source: { type: "uri", uri },
        name: "source",
      })
      expect(Buffer.from(message.payload.files?.[0]?.data ?? "", "base64").toString("utf8")).toContain(
        "session-prompt.test.ts",
      )
    }),
  )

  it.effect("materializes local image content before admission", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const directory = yield* tmpdirScoped("omnixa-session-prompt-")
      const source = path.join(directory.path, "image.png")
      const bytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      )
      yield* Effect.promise(() => Bun.write(source, bytes))

      const message = yield* session.prompt({
        sessionID,
        text: "Inspect this image",
        files: [{ uri: pathToFileURL(source).href }],
        resume: false,
      })

      expect(message.payload.files).toEqual([
        {
          data: bytes.toString("base64"),
          mime: "image/png",
          source: { type: "uri", uri: pathToFileURL(source).href },
          name: "image.png",
        },
      ])
      const stored = yield* admitted(message.id)
      expect(stored?.type === "user" ? stored.payload.files : undefined).toEqual(message.payload.files)
    }),
  )

  it.effect("normalizes large image content before validating persisted Base64", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const pixel = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      )
      const bytes = Buffer.concat([pixel, Buffer.alloc(4_323_030 - pixel.length)])
      const data = bytes.toString("base64")
      expect(data).toHaveLength(5_764_040)

      const message = yield* session.prompt({
        sessionID,
        text: "Inspect this image",
        files: [{ uri: `data:image/png;base64,${data}` }],
        resume: false,
      })

      expect(message.payload.files).toEqual([
        {
          data: "AA==",
          mime: "image/png",
          source: { type: "inline" },
        },
      ])
    }),
  )

  it.effect("sniffs data URL content instead of trusting its declared MIME", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const uri = `data:video/mp2t;base64,${Buffer.from("export const value = 1\n").toString("base64")}`

      const message = yield* session.prompt({
        sessionID,
        text: "Inspect this",
        files: [{ uri, name: "main.ts" }],
        resume: false,
      })

      expect(message.payload.files).toEqual([
        {
          data: Buffer.from("export const value = 1\n").toString("base64"),
          mime: "text/plain",
          source: { type: "inline" },
          name: "main.ts",
        },
      ])
    }),
  )

  it.effect("rejects malformed base64 data URLs", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const uri = "data:image/png;base64,not-base64"

      const error = yield* session
        .prompt({
          sessionID,
          text: "Inspect this",
          files: [{ uri, name: "image.png" }],
          resume: false,
        })
        .pipe(Effect.flip)

      expect(error).toMatchObject({
        _tag: "Session.AttachmentError",
        uri: "image.png",
        message: "Invalid attachment data URL: image.png",
      })
    }),
  )

  it.effect("rejects oversized inline attachments without echoing their bytes", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const uri = `data:application/octet-stream;base64,${Buffer.alloc(20 * 1024 * 1024 + 1).toString("base64")}`

      const error = yield* session
        .prompt({
          sessionID,
          text: "Inspect this",
          files: [{ uri }],
          resume: false,
        })
        .pipe(Effect.flip)

      expect(error).toMatchObject({
        _tag: "Session.AttachmentError",
        uri: "inline attachment",
        message: "Attachment exceeds the 20971520 byte limit: inline attachment",
      })
    }),
  )

  it.effect("streams durable Session events after an aggregate sequence", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service
      const publicEvents = (input: { sessionID: Session.ID; after?: number }) =>
        session
          .log({ ...input, follow: true })
          .pipe(Stream.filter((item): item is SessionEvent.DurableEvent => !Bus.isSynced(item)))
      const fiber = yield* publicEvents({ sessionID }).pipe(Stream.take(4), Stream.runCollect, Effect.forkScoped)
      yield* Effect.yieldNow

      yield* session.prompt({ sessionID, text: "First", resume: false })
      yield* session.prompt({ sessionID, text: "Second", resume: false })
      yield* SessionInbox.promote(db, bus, sessionID, "steer")
      const streamed = Array.from(yield* Fiber.join(fiber))

      expect(streamed.map((event): [number | undefined, string] => [event.durable?.seq, event.type])).toEqual([
        [0, "session.inbox.enqueued"],
        [1, "session.inbox.enqueued"],
        [2, "session.inbox.delivered"],
        [3, "session.inbox.delivered"],
      ])
      expect(
        Array.from(
          yield* publicEvents({ sessionID, after: streamed[0].durable?.seq }).pipe(Stream.take(1), Stream.runCollect),
        ).map((event): [number | undefined, string] => [event.durable?.seq, event.type]),
      ).toEqual([[1, "session.inbox.enqueued"]])
    }),
  )

  it.effect("resumes through a recorded message without appending another prompt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const message = yield* session.prompt({
        sessionID,
        text: "Fix the failing tests",
        resume: false,
      })

      executionCalls.length = 0
      wakeCalls.length = 0
      yield* session.resume(sessionID)

      expect(yield* session.messages({ sessionID })).toEqual([])
      expect((yield* session.inbox(sessionID)).map((item) => item.id)).toEqual([message.id])
      expect(executionCalls).toEqual([sessionID])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("records distinct messages when the ID is omitted", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const input = { sessionID, text: "Fix the failing tests", resume: false }

      const first = yield* session.prompt(input)
      const second = yield* session.prompt(input)

      expect(second.id).not.toBe(first.id)
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* admittedCount).toBe(2)
    }),
  )

  it.effect("returns the original recorded message when the ID is retried", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const input = {
        sessionID,
        id: messageID,
        text: "Fix the failing tests",
        resume: false,
      }

      const first = yield* session.prompt(input)
      const retried = yield* session.prompt(input)

      expect(retried).toEqual(first)
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* admittedCount).toBe(1)
    }),
  )

  it.effect("reconciles an exact retry from the promoted message without admission history", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service
      const input = { sessionID, id: messageID, text: "Fix the failing tests", resume: false }
      const first = yield* session.prompt(input)
      yield* SessionInbox.promote(db, bus, sessionID, "steer")
      yield* db.delete(EventTable).where(eq(EventTable.aggregate_id, sessionID)).run().pipe(Effect.orDie)

      const retried = yield* session.prompt(input)

      expect(retried).toMatchObject({ id: first.id, type: "user", payload: { text: first.payload.text } })
      expect(yield* session.messages({ sessionID })).toMatchObject([
        { id: messageID, type: "user", text: "Fix the failing tests" },
      ])
    }),
  )

  it.effect("ignores delivery when retrying a promoted message", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service
      const input = { sessionID, id: messageID, text: "Fix the failing tests", resume: false }
      yield* session.prompt(input)
      yield* SessionInbox.promote(db, bus, sessionID, "steer")

      const retried = yield* session.prompt({ ...input, delivery: "queue" })

      expect(retried).toMatchObject({ id: messageID, type: "user", payload: { text: input.text } })
      expect(yield* admitted(messageID)).toBeUndefined()
    }),
  )

  it.effect("wakes execution when an exact prompt retry recovers a committed message", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const input = {
        sessionID,
        id: messageID,
        text: "Recover committed prompt",
        resume: false,
      }
      const first = yield* session.prompt(input)
      wakeCalls.length = 0

      const retried = yield* session.prompt({ ...input, resume: true })

      expect(retried).toEqual(first)
      expect(wakeCalls).toEqual([sessionID])
    }),
  )

  it.effect("keeps the first admission when one ID is reused with a different prompt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service

      const first = yield* session.prompt({
        sessionID,
        id: messageID,
        text: "Fix the failing tests",
      })
      const retried = yield* session.prompt({
        sessionID,
        id: messageID,
        text: "Delete the failing tests",
        resume: false,
      })

      expect(retried).toEqual(first)
      expect(retried.payload.text).toBe("Fix the failing tests")
      expect(yield* session.messages({ sessionID })).toHaveLength(0)
      expect(yield* admittedCount).toBe(1)
    }),
  )

  it.effect("keeps the first admission's delivery mode when one ID is reused with another", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service

      const first = yield* session.prompt({
        id: messageID,
        sessionID,
        text: "Fix the failing tests",
        resume: false,
      })
      const retried = yield* session.prompt({
        id: messageID,
        sessionID,
        text: "Fix the failing tests",
        delivery: "queue",
        resume: false,
      })

      expect(retried).toEqual(first)
      expect(retried.delivery).toBe("steer")
      expect(yield* admittedCount).toBe(1)
    }),
  )

  it.effect("returns one recorded message to concurrent exact retries", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const input = {
        sessionID,
        id: messageID,
        text: "Fix the failing tests",
        resume: false,
      }

      const messages = yield* Effect.all([session.prompt(input), session.prompt(input)], { concurrency: "unbounded" })

      expect(messages[1]).toEqual(messages[0])
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* admittedCount).toBe(1)
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxEnqueued.type, 1))).toBe(1)
    }),
  )

  it.effect("promotes one message once under concurrent promotion attempts", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      yield* session.prompt({
        id: messageID,
        sessionID,
        text: "Promote once",
        resume: false,
      })

      yield* Effect.all(
        [SessionInbox.promote(db, bus, sessionID, "steer"), SessionInbox.promote(db, bus, sessionID, "steer")],
        { concurrency: "unbounded" },
      )

      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxDelivered.type, 1))).toBe(1)
      expect(yield* admitted(messageID)).toBeUndefined()
      expect(yield* session.messages({ sessionID })).toMatchObject([
        { id: messageID, type: "user", text: "Promote once" },
      ])
    }),
  )

  it.effect("reprojects pending inbox input without scheduling execution", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      wakeCalls.length = 0
      yield* session.prompt({
        id: messageID,
        sessionID,
        text: "Replay pending",
        resume: false,
      })
      const syntheticID = SessionMessage.ID.create()
      yield* session.synthetic({ id: syntheticID, sessionID, text: "Replay synthetic", resume: false })
      const recorded = yield* db
        .select()
        .from(EventTable)
        .where(eq(EventTable.aggregate_id, sessionID))
        .all()
        .pipe(Effect.orDie)

      yield* bus.remove(sessionID)
      yield* db.delete(SessionInboxTable).where(eq(SessionInboxTable.session_id, sessionID)).run().pipe(Effect.orDie)
      yield* db
        .delete(SessionMessageTable)
        .where(eq(SessionMessageTable.session_id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        recorded.map((event) => ({
          id: event.id,
          created: event.created,
          aggregateID: event.aggregate_id,
          seq: event.seq,
          type: event.type,
          data: event.data,
        })),
        (event) => bus.replay(event),
        { discard: true },
      )

      expect(yield* admitted(messageID)).toMatchObject({
        id: messageID,
        type: "user",
        payload: { text: "Replay pending" },
      })
      expect(yield* admitted(syntheticID)).toMatchObject({
        id: syntheticID,
        type: "synthetic",
        payload: { text: "Replay synthetic" },
      })
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("rejects reuse of one globally unique message ID across sessions", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      const session = yield* Session.Service
      const other = Session.ID.make("ses_prompt_other")
      yield* db
        .insert(SessionTable)
        .values({
          id: other,
          project_id: Project.ID.global,
          slug: "other",
          directory: "/project",
          title: "other",
          version: "test",
        })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie)
      yield* session.prompt({ id: messageID, sessionID, text: "Fix the failing tests", resume: false })
      const failure = yield* session
        .prompt({ id: messageID, sessionID: other, text: "Fix the failing tests", resume: false })
        .pipe(Effect.flip)

      expect(failure).toMatchObject({ _tag: "Session.PromptConflictError", sessionID: other, messageID })
    }),
  )

  it.effect("rejects a prompt ID already used by visible Session history", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const { db } = yield* Database.Service
      const {
        id: _,
        type,
        ...data
      } = encodeMessage({
        id: messageID,
        type: "synthetic",
        text: "Existing history",
        time: { created: DateTime.makeUnsafe(0) },
      })
      yield* db
        .insert(SessionMessageTable)
        .values({ id: messageID, session_id: sessionID, type, seq: 0, time_created: 0, data })
        .run()
        .pipe(Effect.orDie)

      const failure = yield* session
        .prompt({
          id: messageID,
          sessionID,
          text: "Conflicting prompt",
          resume: false,
        })
        .pipe(Effect.flip)

      expect(failure).toMatchObject({ _tag: "Session.PromptConflictError", sessionID, messageID })
      expect(yield* admitted(messageID)).toBeUndefined()
    }),
  )

  it.effect("starts execution by default after recording the prompt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      executionCalls.length = 0
      wakeCalls.length = 0

      yield* session.prompt({ sessionID, text: "Run by default" })

      expect(executionCalls).toEqual([])
      expect(wakeCalls).toEqual([sessionID])
    }),
  )

  it.effect("starts execution when resume is explicitly true", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      executionCalls.length = 0
      wakeCalls.length = 0

      yield* session.prompt({
        sessionID,
        text: "Run explicitly",
        resume: true,
      })

      expect(executionCalls).toEqual([])
      expect(wakeCalls).toEqual([sessionID])
    }),
  )

  it.effect("only records the prompt when resume is false", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      executionCalls.length = 0
      wakeCalls.length = 0

      yield* session.prompt({ sessionID, text: "Do not run", resume: false })

      expect(executionCalls).toEqual([])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("keeps the first admission's metadata when one ID is reused with other metadata", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const input = {
        id: messageID,
        sessionID,
        text: "Deploy",
        metadata: { source: "api" },
        resume: false,
      }

      const first = yield* session.prompt(input)
      const retried = yield* session.prompt(input)
      const differing = yield* session.prompt({ ...input, metadata: { source: "plugin" } })

      expect(retried).toEqual(first)
      expect(differing).toEqual(first)
      expect(first.payload.metadata).toEqual({ source: "api" })
      expect(yield* admittedCount).toBe(1)
    }),
  )

  it.effect("durably admits synthetic input before transcript promotion", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service

      const input = yield* session.synthetic({
        id: messageID,
        sessionID,
        text: "Background work completed",
        description: "shell completion",
        metadata: { job: "shell" },
        resume: false,
      })

      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* admitted(input.id)).toMatchObject({
        type: "synthetic",
        sessionID,
        delivery: "steer",
        payload: {
          text: "Background work completed",
          description: "shell completion",
          metadata: { job: "shell" },
        },
      })

      yield* SessionInbox.promote(db, bus, sessionID, "steer")

      expect(yield* session.messages({ sessionID })).toMatchObject([
        {
          id: messageID,
          type: "synthetic",
          text: "Background work completed",
          description: "shell completion",
          metadata: { job: "shell" },
        },
      ])
    }),
  )

  it.effect("reconciles synthetic retries from the promoted message regardless of payload", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const database = yield* Database.Service
      const input = { id: messageID, sessionID, text: "Completed", resume: false }

      const entries = yield* Effect.all([session.synthetic(input), session.synthetic(input)], {
        concurrency: "unbounded",
      })
      yield* SessionInbox.promote(database.db, bus, sessionID, "steer")
      const promotedRetry = yield* session.synthetic(input)
      const differing = yield* session.synthetic({ ...input, text: "Different completion" })

      expect(entries[1]).toEqual(entries[0])
      expect(promotedRetry).toMatchObject({ id: messageID, type: "synthetic", payload: { text: "Completed" } })
      expect(differing).toMatchObject({ id: messageID, type: "synthetic", payload: { text: "Completed" } })
      expect(yield* admittedCount).toBe(0)
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxEnqueued.type, 1))).toBe(1)
    }),
  )

  it.effect("keeps queued input pending until the idle boundary", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service

      const input = yield* session.synthetic({
        sessionID,
        text: "Queued completion",
        delivery: "queue",
        resume: false,
      })

      expect(input.delivery).toBe("queue")
      expect(yield* SessionInbox.has(db, sessionID, "input")).toBe(true)
      expect(yield* SessionInbox.promote(db, bus, sessionID, "steer")).toBe(0)
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect(yield* SessionInbox.promote(db, bus, sessionID, "input")).toBe(1)
      expect(yield* SessionInbox.has(db, sessionID, "input")).toBe(false)
      expect(yield* session.messages({ sessionID })).toMatchObject([
        { id: input.id, type: "synthetic", text: "Queued completion" },
      ])
    }),
  )

  it.effect("promotes prompt and synthetic steers in admission order", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service

      yield* session.prompt({
        sessionID,
        text: "First prompt",
        resume: false,
      })
      yield* session.synthetic({ sessionID, text: "Background completion", resume: false })
      yield* session.prompt({
        sessionID,
        text: "Second prompt",
        resume: false,
      })

      yield* SessionInbox.promote(db, bus, sessionID, "steer")

      expect(
        (yield* session.messages({ sessionID, order: "asc" })).map((message) =>
          message.type === "user" || message.type === "synthetic" ? message.text : message.type,
        ),
      ).toEqual(["First prompt", "Background completion", "Second prompt"])
    }),
  )
})

describe("Session.inbox", () => {
  it.effect("fails for an unknown session", () =>
    Effect.gen(function* () {
      const session = yield* Session.Service
      expect(yield* session.inbox(Session.ID.make("ses_missing")).pipe(Effect.flip)).toMatchObject({
        _tag: "Session.NotFoundError",
      })
    }),
  )

  it.effect("lists admitted work in admission order until promotion", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service

      const first = yield* session.prompt({ sessionID, text: "First steer", resume: false })
      const queued = yield* session.synthetic({
        sessionID,
        text: "Queued completion",
        delivery: "queue",
        resume: false,
      })
      const second = yield* session.prompt({ sessionID, text: "Second steer", resume: false })

      expect(yield* session.inbox(sessionID)).toMatchObject([
        { id: first.id, type: "user", delivery: "steer" },
        { id: queued.id, type: "synthetic", delivery: "queue" },
        { id: second.id, type: "user", delivery: "steer" },
      ])

      expect(yield* SessionInbox.promote(db, bus, sessionID, "input")).toBe(2)
      expect(yield* session.inbox(sessionID)).toMatchObject([{ id: queued.id, type: "synthetic" }])

      expect(yield* SessionInbox.promote(db, bus, sessionID, "input")).toBe(1)
      expect(yield* session.inbox(sessionID)).toEqual([])
    }),
  )

  it.effect("lists an unhandled compaction until it is cancelled", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const { db } = yield* Database.Service

      const barrier = yield* session.compact({ sessionID })
      expect(yield* SessionInbox.has(db, sessionID, "input")).toBe(true)
      expect(yield* session.inbox(sessionID)).toMatchObject([{ id: barrier.id, type: "compaction" }])

      yield* session.cancelInbox({ sessionID, inboxID: barrier.id })
      expect(yield* SessionInbox.has(db, sessionID, "input")).toBe(false)
      expect(yield* session.inbox(sessionID)).toEqual([])
    }),
  )

  it.effect("keeps cancelled user input terminal without admitting or waking it again", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const inputID = SessionMessage.ID.make("msg_cancelled_queue")
      yield* session.prompt({
        id: inputID,
        sessionID,
        text: "Queue this",
        delivery: "queue",
        resume: false,
      })

      yield* session.cancelInbox({ sessionID, inboxID: inputID })

      expect(yield* session.inbox(sessionID)).toEqual([])
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxCancelled.type, 1))).toBe(1)
      expect(yield* session.cancelInbox({ sessionID, inboxID: inputID }).pipe(Effect.flip)).toMatchObject({
        _tag: "Session.InboxConflictError",
        sessionID,
        inboxID: inputID,
      })
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxCancelled.type, 1))).toBe(1)

      wakeCalls.length = 0
      expect(
        yield* session
          .prompt({
            id: inputID,
            sessionID,
            text: "Retry cancelled input",
            delivery: "queue",
          })
          .pipe(Effect.flip),
      ).toMatchObject({ _tag: "Session.PromptConflictError", sessionID, messageID: inputID, reason: "cancelled" })
      expect(yield* session.inbox(sessionID)).toEqual([])
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxEnqueued.type, 1))).toBe(1)
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("reports delivered input as unavailable for cancellation and preserves first admission", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const database = yield* Database.Service
      const first = yield* session.prompt({ sessionID, text: "Already delivered", resume: false })
      yield* SessionInbox.promote(database.db, bus, sessionID, "steer")
      expect(yield* session.cancelInbox({ sessionID, inboxID: first.id }).pipe(Effect.flip)).toMatchObject({
        _tag: "Session.InboxConflictError",
        sessionID,
        inboxID: first.id,
        reason: "delivered",
      })
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxCancelled.type, 1))).toBe(0)
      expect(yield* session.prompt({ sessionID, id: first.id, text: "Ignored retry", resume: false })).toMatchObject({
        id: first.id,
        payload: { text: "Already delivered" },
      })
    }),
  )

  it.effect("moves pending input between steer and queue delivery", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const queued = yield* session.synthetic({
        sessionID,
        text: "Steer this",
        delivery: "queue",
        resume: false,
      })
      const alreadySteered = yield* session.prompt({ sessionID, text: "Already steer", resume: false })
      wakeCalls.length = 0

      yield* session.steerInbox({ sessionID, inboxID: queued.id })

      expect(yield* session.inbox(sessionID)).toMatchObject([
        { id: queued.id, delivery: "steer" },
        { id: alreadySteered.id, delivery: "steer" },
      ])
      expect(wakeCalls).toEqual([sessionID])
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxDeliveryChanged.type, 1))).toBe(1)

      wakeCalls.length = 0
      yield* session.queueInbox({ sessionID, inboxID: queued.id })
      expect(yield* session.inbox(sessionID)).toMatchObject([
        { id: queued.id, delivery: "queue" },
        { id: alreadySteered.id, delivery: "steer" },
      ])
      expect(wakeCalls).toEqual([])
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxDeliveryChanged.type, 1))).toBe(2)

      expect(yield* session.steerInbox({ sessionID, inboxID: alreadySteered.id }).pipe(Effect.flip)).toMatchObject({
        _tag: "Session.InboxConflictError",
        sessionID,
        inboxID: alreadySteered.id,
      })
      yield* session.cancelInbox({ sessionID, inboxID: alreadySteered.id })
      expect(wakeCalls).toEqual([])
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxDeliveryChanged.type, 1))).toBe(2)
      expect(yield* eventCount(Bus.versionedType(SessionEvent.InboxCancelled.type, 1))).toBe(1)
    }),
  )

  it.effect("serializes concurrent prompts racing to commit a staged revert", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* Session.Service
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service

      const boundary = yield* session.prompt({ sessionID, text: "Revert target", resume: false })
      yield* SessionInbox.promote(db, bus, sessionID, "steer")
      yield* bus.publish(SessionEvent.RevertEvent.Staged, {
        sessionID,
        revert: { messageID: boundary.id, files: [] },
      })

      const [first, second] = yield* Effect.all(
        [
          session.prompt({ sessionID, text: "Concurrent A", resume: false }),
          session.prompt({ sessionID, text: "Concurrent B", resume: false }),
        ],
        { concurrency: "unbounded" },
      )
      expect(first.id).not.toBe(second.id)
      expect(yield* session.messages({ sessionID })).toEqual([])
      expect((yield* session.inbox(sessionID)).map((item) => item.id).sort()).toEqual([first.id, second.id].sort())
    }),
  )
})

const selectedHandle = Effect.fnUntraced(function* (input?: {
  source?: string
  missing?: boolean
  modelGate?: Effect.Effect<void>
  activationGate?: Effect.Effect<void>
}) {
  const instances = yield* Instance.Service
  const hooks = Context.get(yield* Layer.build(LayerNode.compile(PluginHooks.node)), PluginHooks.Service)
  const layer = Layer.mergeAll(
    Layer.succeed(PluginHooks.Service, hooks),
    Layer.mock(Plugin.Service, { awaitActivation: input?.activationGate ?? Effect.void }),
    Layer.mock(Model.Service, {
      selection: () => Effect.succeed(Model.Ref.parse("test/shared")),
      get: (providerID, modelID) =>
        (input?.modelGate ?? Effect.void).pipe(
          Effect.andThen(
            Effect.sync(() =>
              !input?.missing && providerID === "test" && modelID === "shared"
                ? { ...Model.Info.default(providerID, modelID), sourceRevision: input?.source ?? "source-A" }
                : undefined,
            ),
          ),
        ),
      revision: () => 0,
    }),
    Layer.mock(Provider.Service, {
      get: (id) => Effect.succeed(id === "test" ? Provider.Info.empty(id) : undefined),
      revision: () => 0,
    }),
    Layer.mock(Integration.Service, {
      revision: () => 0,
      get: () => Effect.undefined,
      oauth: {
        connect: () => Effect.die("Unused fixture OAuth connect"),
        status: () => Effect.die("Unused fixture OAuth status"),
        complete: () => Effect.die("Unused fixture OAuth completion"),
        cancel: () => Effect.die("Unused fixture OAuth cancellation"),
      },
      command: {
        connect: () => Effect.die("Unused fixture command connect"),
        status: () => Effect.die("Unused fixture command status"),
        cancel: () => Effect.die("Unused fixture command cancellation"),
      },
      connection: {
        resolve: () => Effect.die("Unused selection fixture resolution"),
        key: () => Effect.die("Unused selection fixture key creation"),
        external: () => Effect.die("Unused selection fixture external creation"),
        activate: () => Effect.die("Unused selection fixture activation"),
        update: () => Effect.die("Unused selection fixture update"),
        remove: () => Effect.die("Unused selection fixture removal"),
        status: () => Effect.die("Unused selection fixture status"),
        active: () => Effect.succeed({ type: "env", name: "P0_ACCOUNT_A" }),
        get: (_id, connection) =>
          Effect.succeed(
            connection.type === "env" && connection.name === "P0_ACCOUNT_A"
              ? { type: "env", name: connection.name }
              : undefined,
          ),
      },
    }),
  )
  const handles = yield* make().pipe(
    Effect.provideService(Instance.Service, {
      provide: (session) => (effect) => effect.pipe(Effect.provide(layer), instances.provide(session)),
    }),
  )
  return Object.assign(handles.forSession(sessionID), { hooks })
})

describe("Session.prompt source admission", () => {
  for (const operation of ["prompt", "binding"] as const) {
    it.live(`waits for provider activation before ${operation} reads its connection catalog`, () =>
      Effect.gen(function* () {
        yield* setup
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const reads = { count: 0 }
        const handle = yield* selectedHandle({
          activationGate: Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
          modelGate: Effect.sync(() => {
            reads.count++
          }),
        })
        const pending = yield* (
          operation === "prompt"
            ? handle.prompt({ text: "Cold location", resume: false }).pipe(Effect.asVoid)
            : handle.bindConnection({
                providerID: Provider.ID.make("test"),
                connection: { type: "env", name: "P0_ACCOUNT_A" },
              })
        ).pipe(Effect.exit, Effect.forkChild)
        expect(
          yield* Effect.raceFirst(
            Deferred.await(entered).pipe(Effect.as("waiting")),
            Fiber.await(pending).pipe(Effect.as("finished")),
          ),
        ).toBe("waiting")
        expect(reads.count).toBe(0)
        yield* Deferred.succeed(release, undefined)
        expect(Exit.isSuccess(yield* Fiber.join(pending))).toBeTrue()
        expect(yield* handle.get()).toMatchObject({
          modelBindings: { test: { type: "env", name: "P0_ACCOUNT_A" } },
          selectionRevision: 1,
        })
      }),
    )
  }

  it.live("reconciles an existing manual compaction before revalidating its changed source", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      const first = yield* handle.compact({ id: messageID })
      const unavailable = yield* selectedHandle({ missing: true })
      expect(yield* unavailable.compact({ id: messageID })).toEqual(first)
      expect(yield* unavailable.compact({ id: SessionMessage.ID.create() })).toEqual(first)
    }),
  )

  it.live("captures the active input source for manual compaction when the draft default is unavailable", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      const bus = yield* Bus.Service
      const database = yield* Database.Service
      const admitted = yield* handle.prompt({ text: "Running account A input", resume: false })
      yield* SessionInbox.promote(database.db, bus, sessionID, "input", undefined, { anchorInputID: admitted.id })
      yield* bus.publish(SessionEvent.ModelSelected, { sessionID, model: Model.Ref.parse("other/unavailable") })
      const control = yield* handle.compact({})
      expect(control).toMatchObject({
        type: "compaction",
        payload: {
          selection: {
            model: { ...Model.Ref.parse("test/shared"), connection: { type: "env", name: "P0_ACCOUNT_A" } },
            sourceRevision: "source-A",
          },
        },
      })
    }),
  )

  it.live("binds a different platform without changing the selected model or active input", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      const selected = Model.Ref.parse("other/existing")
      yield* bus.publish(SessionEvent.ModelSelected, { sessionID, model: selected })
      const executionModel: Model.Intent = { model: selected, selectionRevision: 1 }
      yield* database.db
        .update(SessionTable)
        .set({ execution_model: executionModel })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* handle.bindConnection({
        providerID: Provider.ID.make("test"),
        connection: { type: "env", name: "P0_ACCOUNT_A" },
        selectionRevision: 1,
      })
      const after = yield* handle.get()
      expect(after.model).toMatchObject(selected)
      expect(after.modelBindings).toEqual({ [Provider.ID.make("test")]: { type: "env", name: "P0_ACCOUNT_A" } })
      expect(after.selectionRevision).toBe(2)
      const row = yield* database.db
        .select()
        .from(SessionTable)
        .where(eq(SessionTable.id, sessionID))
        .get()
        .pipe(Effect.orDie)
      expect(row?.execution_model).toEqual(executionModel)
    }),
  )

  it.live("updates a selected platform binding and keeps other platforms", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      yield* bus.publish(SessionEvent.ModelSelected, {
        sessionID,
        model: { ...Model.Ref.parse("test/shared"), connection: { type: "env", name: "OLD_ACCOUNT" } },
      })
      yield* database.db
        .update(SessionTable)
        .set({
          model_bindings: {
            [Provider.ID.make("other")]: { type: "env", name: "OTHER_ACCOUNT" },
            [Provider.ID.make("test")]: { type: "env", name: "OLD_ACCOUNT" },
          },
        })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* handle.bindConnection({
        providerID: Provider.ID.make("test"),
        connection: { type: "env", name: "P0_ACCOUNT_A" },
      })
      expect(yield* handle.get()).toMatchObject({
        model: { ...Model.Ref.parse("test/shared"), connection: { type: "env", name: "P0_ACCOUNT_A" } },
        modelBindings: { other: { type: "env", name: "OTHER_ACCOUNT" }, test: { type: "env", name: "P0_ACCOUNT_A" } },
      })
    }),
  )

  it.live("rejects unavailable or stale platform bindings without durable changes", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      const before = yield* handle.get()
      const missing = yield* handle
        .bindConnection({
          providerID: Provider.ID.make("test"),
          connection: { type: "env", name: "UNKNOWN_ACCOUNT" },
        })
        .pipe(Effect.exit)
      expect(Exit.isFailure(missing)).toBeTrue()
      if (Exit.isFailure(missing))
        expect(Cause.squash(missing.cause)).toMatchObject({ kind: "model_source_unavailable" })
      const stale = yield* handle
        .bindConnection({
          providerID: Provider.ID.make("test"),
          connection: { type: "env", name: "P0_ACCOUNT_A" },
          selectionRevision: 10,
        })
        .pipe(Effect.exit)
      expect(Exit.isFailure(stale)).toBeTrue()
      if (Exit.isFailure(stale)) expect(Cause.squash(stale.cause)).toMatchObject({ kind: "selection_changed" })
      expect(yield* handle.get()).toEqual(before)
    }),
  )

  it.live("rolls back a current model choice when its input ends during preparation", () =>
    Effect.gen(function* () {
      yield* setup
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const initial = yield* selectedHandle()
      const bus = yield* Bus.Service
      const database = yield* Database.Service
      const first = yield* initial.prompt({ text: "Current input", resume: false })
      yield* SessionInbox.promote(database.db, bus, sessionID, "input", undefined, { anchorInputID: first.id })
      const second = yield* initial.prompt({ text: "Next input", delivery: "queue", resume: false })
      const handle = yield* selectedHandle({
        modelGate: Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
      })
      const before = yield* handle.get()
      const pending = yield* handle
        .switchModel({ model: Model.Ref.parse("test/shared"), apply: "current", anchorInputID: first.id })
        .pipe(Effect.exit, Effect.forkChild)
      yield* awaitWithTimeout(Deferred.await(entered), "Current model preparation did not start")
      yield* bus.publish(SessionEvent.Execution.Succeeded, { sessionID, resultAnchorInputID: first.id })
      yield* SessionInbox.promote(database.db, bus, sessionID, "input", undefined, { anchorInputID: second.id })
      yield* Deferred.succeed(release, undefined)
      const outcome = yield* Fiber.join(pending)
      expect(Exit.isFailure(outcome)).toBeTrue()
      if (Exit.isFailure(outcome)) expect(Cause.squash(outcome.cause)).toMatchObject({ kind: "current_input_changed" })
      expect((yield* handle.get()).model).toEqual(before.model)
      const row = yield* database.db
        .select()
        .from(SessionTable)
        .where(eq(SessionTable.id, sessionID))
        .get()
        .pipe(Effect.orDie)
      expect(row?.execution_model).toMatchObject({ model: Model.Ref.parse("test/shared") })
    }),
  )

  it.live("rejects applying a current model after its target input ended", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      const request = {
        model: Model.Ref.parse("test/shared"),
        apply: "current" as const,
        anchorInputID: SessionMessage.ID.make("msg_ended_current_target"),
        selectionRevision: 0,
      }
      const outcome = yield* handle.switchModel(request).pipe(Effect.exit)
      expect(Exit.isFailure(outcome)).toBeTrue()
      if (Exit.isFailure(outcome))
        expect(Cause.squash(outcome.cause)).toMatchObject({
          _tag: "Session.ControllerConflictError",
          kind: "current_input_changed",
        })
      expect((yield* handle.get()).model).toBeUndefined()
    }),
  )

  it.live("freezes a current source even when the selected default is already equal", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      const bus = yield* Bus.Service
      const database = yield* Database.Service
      const selected = { ...Model.Ref.parse("test/shared"), connection: { type: "env" as const, name: "P0_ACCOUNT_A" } }
      const first = yield* handle.prompt({
        text: "Keep this input source",
        selection: { model: selected },
        resume: false,
      })
      yield* SessionInbox.promote(database.db, bus, sessionID, "input", undefined, { anchorInputID: first.id })
      yield* bus.publish(SessionEvent.ModelSelected, { sessionID, model: selected })
      const request = { model: selected, apply: "current" as const, anchorInputID: first.id }
      yield* handle.switchModel(request)
      const row = yield* database.db
        .select()
        .from(SessionTable)
        .where(eq(SessionTable.id, sessionID))
        .get()
        .pipe(Effect.orDie)
      expect(row?.execution_model).toMatchObject({ model: selected, sourceRevision: "source-A", selectionRevision: 3 })
      expect((yield* handle.get()).model).toMatchObject(selected)
    }),
  )

  it.live("rejects a stale selection revision before changing the Session default", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      const bus = yield* Bus.Service
      yield* bus.publish(SessionEvent.ModelSelected, { sessionID, model: Model.Ref.parse("test/old") })
      const request = { model: Model.Ref.parse("test/shared"), apply: "future" as const, selectionRevision: 0 }
      const outcome = yield* handle.switchModel(request).pipe(Effect.exit)
      expect(Exit.isFailure(outcome)).toBeTrue()
      if (Exit.isFailure(outcome)) expect(Cause.squash(outcome.cause)).toMatchObject({ kind: "selection_changed" })
      expect((yield* handle.get()).model).toMatchObject(Model.Ref.parse("test/old"))
    }),
  )

  it.live("rejects a missing model, provider, connection, and variant without admitting or waking", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      wakeCalls.length = 0
      const intents: Model.Intent[] = [
        { model: Model.Ref.parse("missing/shared") },
        { model: Model.Ref.parse("test/missing") },
        { model: { ...Model.Ref.parse("test/shared"), connection: { type: "env", name: "P0_ACCOUNT_B" } } },
        { model: { ...Model.Ref.parse("test/shared"), variant: Model.VariantID.make("missing") } },
      ]
      for (const selection of intents) {
        expect(yield* handle.prompt({ text: "Must stay in the draft", selection }).pipe(Effect.flip)).toMatchObject({
          _tag: "Session.ControllerConflictError",
          field: "model",
        })
      }
      expect(yield* admittedCount).toBe(0)
      expect(wakeCalls).toEqual([])
    }),
  )

  it.live("rejects a stale observed source and records the actual current version on first admission", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      const model = { ...Model.Ref.parse("test/shared"), connection: { type: "env" as const, name: "P0_ACCOUNT_A" } }
      wakeCalls.length = 0
      expect(
        yield* handle
          .prompt({
            text: "Stale configuration",
            selection: { model, selectionRevision: 0, sourceRevision: "source-old" },
          })
          .pipe(Effect.flip),
      ).toMatchObject({ _tag: "Session.PromptConflictError", reason: "source_changed" })
      expect(yield* admittedCount).toBe(0)
      expect(wakeCalls).toEqual([])
      const first = yield* handle.prompt({
        id: messageID,
        text: "Accepted configuration",
        selection: { model, selectionRevision: 0, sourceRevision: "source-A" },
        resume: false,
      })
      expect(first.payload.selection).toMatchObject({ model, sourceRevision: "source-A" })
      const staleHandle = yield* selectedHandle({ missing: true, source: "changed" })
      expect(yield* staleHandle.prompt({ id: messageID, text: "Retry", selection: { model }, resume: false })).toEqual(
        first,
      )
    }),
  )

  it.live("rejects an internal default captured before a selection changes during preparation", () =>
    Effect.gen(function* () {
      yield* setup
      const handle = yield* selectedHandle()
      const bus = yield* Bus.Service
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* handle.hooks.register("session", "prompt", () =>
        Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      wakeCalls.length = 0
      const pending = yield* handle.prompt({ text: "Captured old default" }).pipe(Effect.flip, Effect.forkChild)
      yield* awaitWithTimeout(Deferred.await(entered), "Prompt did not enter preparation")
      yield* bus.publish(SessionEvent.ModelSelected, { sessionID, model: Model.Ref.parse("test/changed") })
      yield* Deferred.succeed(release, undefined)
      expect(yield* Fiber.join(pending)).toMatchObject({
        _tag: "Session.PromptConflictError",
        reason: "selection_changed",
      })
      expect(yield* admittedCount).toBe(0)
      expect(wakeCalls).toEqual([])
    }),
  )
})

it.live("revalidates the source observed before attachment and hook preparation", () =>
  Effect.gen(function* () {
    yield* setup
    const configuration = { source: "source-A" }
    const handle = yield* selectedHandle(configuration)
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* handle.hooks.register("session", "prompt", () =>
      Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
    )
    wakeCalls.length = 0
    const pending = yield* handle.prompt({ text: "Original source" }).pipe(Effect.flip, Effect.forkChild)
    yield* awaitWithTimeout(Deferred.await(entered), "Prompt did not enter preparation")
    configuration.source = "source-B"
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(pending)).toMatchObject({ _tag: "Session.PromptConflictError", reason: "source_changed" })
    expect(yield* admittedCount).toBe(0)
    expect(wakeCalls).toEqual([])
  }),
)

const cancellationStates = [false, true]
cancellationStates.forEach((cancelled) => {
  it.live(
    cancelled
      ? "reconciles cancellation after a same-ID preparation loses"
      : "returns a same-ID winner after preparation fails",
    () =>
      Effect.gen(function* () {
        yield* setup
        const handle = yield* selectedHandle()
        const admission = yield* SessionInbox.Service
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        yield* handle.hooks.register("session", "prompt", () =>
          Deferred.succeed(entered, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(Effect.die(new Error("Prepared loser"))),
          ),
        )
        wakeCalls.length = 0
        const pending = yield* handle
          .prompt({ id: messageID, text: "Losing preparation", resume: false })
          .pipe(Effect.exit, Effect.forkChild)
        yield* awaitWithTimeout(Deferred.await(entered), "Prompt did not enter preparation")
        const first = yield* admission.admit({
          id: messageID,
          sessionID,
          item: {
            type: "user",
            payload: SessionInbox.UserPayload.make({ text: "Committed winner" }),
            delivery: "queue",
          },
        })
        if (cancelled) yield* admission.cancel({ id: messageID, sessionID })
        yield* Deferred.succeed(release, undefined)
        const result = yield* Fiber.join(pending)
        if (cancelled) {
          expect(result._tag).toBe("Failure")
          if (result._tag === "Failure")
            expect(Cause.squash(result.cause)).toMatchObject({
              _tag: "Session.PromptConflictError",
              reason: "cancelled",
            })
        }
        if (!cancelled) expect(result).toMatchObject({ _tag: "Success", value: first })
        expect(yield* admittedCount).toBe(cancelled ? 0 : 1)
        expect(wakeCalls).toEqual([])
      }),
  )
})
