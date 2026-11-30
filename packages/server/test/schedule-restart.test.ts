import { expect } from "bun:test"
import { Clock, Effect, Exit, Schema, Scope } from "effect"
import { HttpServer } from "effect/http"
import { TestClock } from "effect/testing"
import { Schedule } from "@omnixa/schema/schedule"
import { Session } from "@omnixa/schema/session"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it, pollWithTimeout } from "../../core/test/lib/effect"
import { ServerProcess } from "../src/process"

it.live(
  "AC06: a stopped host catches up once, skips a cancelled reminder and preserves the read receipt across boots",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const clock = yield* TestClock.make()
      const now = Date.now()
      yield* clock.setTime(now)
      const boot = Effect.gen(function* () {
        const scope = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
        const host = yield* ServerProcess.start<never, never>({
          hostname: "127.0.0.1",
          port: 0,
          password: "fixture",
          database: { path: `${dir.path}/reminders.db` },
          config: { directory: dir.path },
          models: { fetch: false },
          fs: { filewatcher: false },
        }).pipe(Effect.provideService(Scope.Scope, scope), Effect.provideService(Clock.Clock, clock))
        const request = (path: string, body?: object, method = body ? "POST" : "GET") =>
          Effect.promise(async () => {
            const url = new URL(path, HttpServer.formatAddress(host.address))
            url.searchParams.set(path.startsWith("/api/") ? "location[directory]" : "directory", dir.path)
            const response = await fetch(url, {
              method,
              headers: { authorization: `Basic ${btoa("omnixa:fixture")}`, "content-type": "application/json" },
              body: JSON.stringify(body),
            })
            const json: unknown = await response.json()
            expect(response.status, `${method} ${path}: ${JSON.stringify(json)}`).toBe(200)
            return json
          })
        return { request, stop: Scope.close(scope, Exit.void) }
      })
      const first = yield* boot
      const session = Schema.decodeUnknownSync(Schema.Struct({ data: Session.Info }))(
        yield* first.request("/api/session", { location: { directory: dir.path }, mode: "assistant", agent: "build" }),
      ).data
      const create = (content: string, offset: number) =>
        first
          .request("/schedule/rule", {
            sessionID: session.id,
            clientIntentID: content,
            kind: "reminder",
            content,
            dueAt: now + offset,
            timezone: "Asia/Shanghai",
          })
          .pipe(Effect.map(Schema.decodeUnknownSync(Schedule.Rule)))
      const cancelled = yield* create("Cancelled before delivery", 60_000)
      const active = yield* create("Rescheduled while online", 60_000)
      const updated = Schema.decodeUnknownSync(Schedule.Rule)(
        yield* first.request(
          `/schedule/rule/${active.id}`,
          { expectedRevision: active.revision, dueAt: now + 120_000 },
          "PATCH",
        ),
      )
      expect(updated.dueAt).toBe(now + 120_000)
      expect(
        Schema.decodeUnknownSync(Schedule.Rule)(
          yield* first.request(`/schedule/rule/${cancelled.id}/cancel`, { expectedRevision: cancelled.revision }),
        ).status,
      ).toBe("cancelled")
      const inboxURL = `/delivery/${session.id}`
      const inbox = Schema.decodeUnknownSync(Schema.Array(Schedule.Delivery))
      expect(inbox(yield* first.request(inboxURL))).toHaveLength(0)
      yield* first.stop
      yield* clock.adjust("3 minutes")
      const second = yield* boot
      const delivered = yield* pollWithTimeout(
        second.request(inboxURL).pipe(
          Effect.map(inbox),
          Effect.map((rows) => (rows.length ? rows : undefined)),
        ),
        "Production boot did not catch up the overdue reminder",
      )
      expect(delivered).toHaveLength(1)
      expect(delivered[0]).toMatchObject({
        scheduleID: active.id,
        content: active.content,
        caughtUp: true,
        isRead: false,
      })
      yield* second.request(`/delivery/${encodeURIComponent(delivered[0]!.deliveryKey)}/read`, {})
      yield* second.stop
      const third = yield* boot
      expect(inbox(yield* third.request(inboxURL))).toEqual([{ ...delivered[0], isRead: true }])
      expect(yield* third.request(`/schedule/rule/${cancelled.id}/runs`)).toEqual([])
      expect(yield* third.request(`/schedule/rule/${active.id}/runs`)).toHaveLength(1)
    }),
)
