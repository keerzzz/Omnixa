import { ApiNotFoundError, ConflictError, InvalidRequestError } from "@omnixa/protocol/errors"
import { WorkspaceRouteContext } from "@omnixa/protocol/middleware/workspace-routing"
import { Environment } from "@omnixa/core/environment/index"
import { FileMutation } from "@omnixa/core/file-mutation"
import { LocationServiceMap } from "@omnixa/core/location-services"
import { KBService } from "@omnixa/core/session/kb-service"
import { PersonalMemory } from "@omnixa/core/session/personal-memory"
import { ScheduleService } from "@omnixa/core/session/schedule-service"
import { ScheduleExecution } from "@omnixa/core/session/schedule-execution"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { HttpApiBuilder } from "effect/http-api"
import { Context, Effect, Layer } from "effect"
import { Api } from "../api"
import { locationRefForRoute } from "../middleware/workspace-routing"

/**
 * Personal memory and schedules use their domain services. KB and import
 * contracts keep their existing unavailable response.
 */
const failClosed = (group: string, name: string) =>
  Effect.fail(
    new InvalidRequestError({
      message: `${group}.${name} is not implemented until the R2 assistant-subsystem port`,
      kind: "not_implemented",
    }),
  )

export const MemoryHandler = HttpApiBuilder.group(Api, "memory", (handlers) =>
  Effect.gen(function* () {
    const memories = yield* PersonalMemory.Service
    const conflict = (error: PersonalMemory.RevisionConflictError) =>
      new ConflictError({ message: error.message, resource: "personal_memory" })
    return handlers
      .handle("memory.list", () => memories.list())
      .handle("memory.pending", () => memories.listPending())
      .handle("memory.propose", ({ payload }) => memories.propose(payload))
      .handle("memory.confirm", ({ params, query }) =>
        Effect.gen(function* () {
          const confirmed = yield* memories
            .confirm(params.id, { expectedRevision: query.expectedRevision })
            .pipe(Effect.mapError(conflict))
          if (!confirmed)
            return yield* new InvalidRequestError({ message: `Memory ${params.id} not found or not pending` })
          return confirmed
        }),
      )
      .handle("memory.reject", ({ params, query }) =>
        Effect.gen(function* () {
          const rejected = yield* memories
            .reject(params.id, { expectedRevision: query.expectedRevision })
            .pipe(Effect.mapError(conflict))
          if (!rejected)
            return yield* new InvalidRequestError({ message: `Memory ${params.id} not found or not pending` })
          return rejected
        }),
      )
      .handle("memory.edit", ({ params, payload }) =>
        Effect.gen(function* () {
          const edited = yield* memories.edit({ id: params.id, ...payload }).pipe(Effect.mapError(conflict))
          if (!edited) return yield* new InvalidRequestError({ message: `Memory ${params.id} not found` })
          return edited
        }),
      )
      .handle("memory.remove", ({ params, query }) =>
        Effect.gen(function* () {
          const removed = yield* memories
            .remove(params.id, { expectedRevision: query.expectedRevision })
            .pipe(Effect.mapError(conflict))
          if (!removed)
            return yield* new InvalidRequestError({ message: `Memory ${params.id} not found or not confirmed` })
          return removed
        }),
      )
  }),
).pipe(Layer.provide(PersonalMemory.layer))

export const KBHandler = HttpApiBuilder.group(Api, "kb", (handlers) =>
  Effect.gen(function* () {
    const locations = yield* LocationServiceMap.Service
    const notFound = (message: string) => new ApiNotFoundError({ name: "NotFoundError", data: { message } })
    const withKB = <A, E>(fn: (kb: KBService.Interface, baseDirFor: (scope: "global" | "project") => string) => Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        const route = yield* WorkspaceRouteContext
        const routeDir = locationRefForRoute(route).directory
        const baseDirFor = (scope: "global" | "project") => (scope === "global" ? Global.Path.config : routeDir)
        const context = yield* locations.contextEffect(locationRefForRoute(route)).pipe(Effect.orDie)
        return yield* Effect.gen(function* () {
          const kb = yield* KBService.Service
          return yield* fn(kb, baseDirFor)
        }).pipe(
          Effect.provide(KBService.layer.pipe(Layer.provide(FileMutation.layer), Layer.provide(FSUtil.layer))),
          Effect.provideService(Environment.Service, Context.get(context, Environment.Service)),
        )
      })

    return handlers
      .handle("kb.list", ({ query }) => withKB((kb) => kb.list({ scope: query.scope, limit: query.limit })))
      .handle("kb.get", ({ params, query }) =>
        withKB((kb) =>
          Effect.gen(function* () {
            const note = yield* kb.get(params.id)
            if (!note || (query.scope && note.scope !== query.scope)) {
              return yield* notFound(`KB note ${params.id} not found`)
            }
            return note
          }),
        ),
      )
      .handle("kb.create", ({ payload }) =>
        withKB((kb, baseDirFor) =>
          Effect.gen(function* () {
            const existing = yield* kb.list({ scope: payload.scope })
            if (existing.some((n) => n.title === payload.title)) {
              return yield* new ConflictError({
                message: `A note titled "${payload.title}" already exists in scope "${payload.scope}"`,
                resource: "kb_note",
              })
            }
            return yield* kb.create({ ...payload, baseDir: baseDirFor(payload.scope) })
          }),
        ),
      )
      .handle("kb.update", ({ params, payload }) =>
        withKB((kb, baseDirFor) =>
          Effect.gen(function* () {
            const current = yield* kb.get(params.id)
            if (!current) return yield* notFound(`KB note ${params.id} not found`)
            if (payload.title && payload.title !== current.title) {
              const existing = yield* kb.list({ scope: current.scope })
              if (existing.some((n) => n.id !== params.id && n.title === payload.title)) {
                return yield* new ConflictError({
                  message: `A note titled "${payload.title}" already exists in scope "${current.scope}"`,
                  resource: "kb_note",
                })
              }
            }
            const updated = yield* kb.update({ id: params.id, ...payload, baseDir: baseDirFor(current.scope) })
            if (!updated) return yield* notFound(`KB note ${params.id} not found`)
            return updated
          }),
        ),
      )
      .handle("kb.remove", ({ params }) =>
        withKB((kb, baseDirFor) =>
          Effect.gen(function* () {
            const current = yield* kb.get(params.id)
            if (!current) return yield* notFound(`KB note ${params.id} not found`)
            yield* kb.remove({ id: params.id, baseDir: baseDirFor(current.scope) })
          }),
        ),
      )
      .handle("kb.backlinks", ({ params, query }) =>
        withKB((kb) =>
          Effect.gen(function* () {
            const current = yield* kb.get(params.id)
            if (!current || (query.scope && current.scope !== query.scope)) {
              return yield* notFound(`KB note ${params.id} not found`)
            }
            const links = yield* kb.backlinks(params.id)
            return query.scope ? links.filter((n) => n.scope === query.scope) : links
          }),
        ),
      )
      .handle("kb.dangling", ({ query }) => withKB((kb) => kb.listDangling({ scope: query.scope })))
      .handle("kb.search", ({ query }) =>
        withKB((kb) => kb.search(query.query, { scope: query.scope, limit: query.limit })),
      )
  }),
)

export const ScheduleHandler = HttpApiBuilder.group(Api, "schedule", (handlers) =>
  Effect.gen(function* () {
    const schedules = yield* ScheduleService.Service
    const deliveries = yield* ScheduleService.DeliveryService
    const execution = yield* ScheduleExecution.Service
    const requireRule = (id: Parameters<ScheduleService.Interface["getRule"]>[0]) =>
      schedules
        .getRule(id)
        .pipe(
          Effect.flatMap((rule) =>
            rule ? Effect.succeed(rule) : Effect.fail(new InvalidRequestError({ message: `Schedule ${id} not found` })),
          ),
        )
    const conflictReasons = new Set(["stale_revision", "conflicting_retry", "overlap"])
    const invalid = (error: Error) =>
      "reason" in error && typeof error.reason === "string" && conflictReasons.has(error.reason)
        ? new ConflictError({ message: error.message, resource: "schedule" })
        : new InvalidRequestError({ message: error.message })
    return handlers
      .handle("schedule.pending", () => schedules.listPending())
      .handle("schedule.list", ({ params }) => schedules.list(params.sessionID))
      .handle("schedule.cancel", ({ params }) =>
        schedules
          .cancel(params.id)
          .pipe(
            Effect.flatMap((schedule) =>
              schedule
                ? Effect.succeed(schedule)
                : Effect.fail(new InvalidRequestError({ message: `Schedule ${params.id} not found` })),
            ),
          ),
      )
      .handle("schedule.create", ({ payload }) => execution.create(payload).pipe(Effect.mapError(invalid)))
      .handle("schedule.rules", ({ params }) => schedules.listRules(params.sessionID))
      .handle("schedule.rule", ({ params }) => requireRule(params.id))
      .handle("schedule.edit", ({ params, payload }) =>
        execution.edit(params.id, payload).pipe(Effect.mapError(invalid)),
      )
      .handle("schedule.pause", ({ params, payload }) =>
        schedules.pauseRule(params.id, payload.expectedRevision).pipe(Effect.mapError(invalid)),
      )
      .handle("schedule.resume", ({ params, payload }) =>
        schedules.resumeRule(params.id, payload.expectedRevision).pipe(Effect.mapError(invalid)),
      )
      .handle("schedule.cancelRule", ({ params, payload }) =>
        schedules.cancelRule(params.id, payload.expectedRevision).pipe(Effect.mapError(invalid)),
      )
      .handle("schedule.runOnce", ({ params, payload }) =>
        execution.runOnce(params.id, payload.expectedRevision).pipe(Effect.mapError(invalid)),
      )
      .handle("schedule.runs", ({ params }) => requireRule(params.id).pipe(Effect.andThen(schedules.runs(params.id))))
      .handle("schedule.cancelRun", ({ params }) =>
        execution.cancelRun(params.occurrenceID).pipe(Effect.mapError(invalid)),
      )
      .handle("delivery.recent", ({ query }) => deliveries.listRecent(query.limit ?? 50))
      .handle("delivery.inbox", ({ params }) => deliveries.listInbox(params.sessionID))
      .handle("delivery.read", ({ params }) => deliveries.markRead(params.deliveryKey))
  }),
)

export const ImportParserHandler = HttpApiBuilder.group(Api, "import-parser", (handlers) =>
  handlers.handle("import-parser.parse", () => failClosed("import-parser", "parse")),
)
