import { Effect } from "effect"
import type { Location } from "@omnixa/schema/location"
import { Database } from "../database/database"
import { LocationServiceMap } from "../location-service-map"
import { Session } from "../session"
import { SessionExecution } from "./execution"
import { SessionInbox } from "./inbox"
import { notebookBinding, notebookExecutionUnavailable, notebookTask } from "./notebook-execution"
import { NotebookResearch, NotebookResearchError } from "./notebook-research"

/** Re-enter each durable stage with the winning IDs. Do not run ordinary prompt hooks or journal private inputs. */
export const makeNotebookSubmission = Effect.gen(function* () {
  const research = yield* NotebookResearch.Service
  const locations = yield* LocationServiceMap.Service
  const db = (yield* Database.Service).db
  const sessions = yield* Session.Service
  const inbox = yield* SessionInbox.Service
  const execution = yield* SessionExecution.Service
  return Effect.fn("NotebookResearch.execute")(function* (input: NotebookResearch.Intent & { location: Location.Ref }) {
    const run = yield* research.reserve(input, { location: input.location, locations })
    if (run.status !== "pending") return run
    const bound = yield* notebookBinding(db, run.sessionID)
    const unavailable = () =>
      new NotebookResearchError({ reason: "restricted_execution_unavailable", message: notebookExecutionUnavailable })
    if (!bound?.ask_target) return yield* unavailable()
    const task = notebookTask(bound.kind, bound.studio_format)
    if (!task) return yield* unavailable()
    const session = yield* sessions
      .create({
        id: run.sessionID,
        location: bound.ask_target.location,
        model: bound.ask_target.model,
        mode: "assistant",
        title: task.title,
      })
      .pipe(Effect.mapError(unavailable))
    if (
      session.mode !== "assistant" ||
      session.location.directory !== input.location.directory ||
      session.location.workspaceID !== input.location.workspaceID
    )
      return yield* unavailable()
    const admitted = yield* inbox
      .admit({
        sessionID: run.sessionID,
        id: run.inputID,
        item: { type: "user", delivery: "queue", payload: { text: task.title } },
        beforeCommit: Effect.gen(function* () {
          if ((yield* notebookBinding(db, run.sessionID))?.ask_target?.cancelled)
            return yield* Effect.die(new SessionInbox.LifecycleConflict({ id: run.inputID }))
        }),
      })
      .pipe(Effect.result)
    if (admitted._tag === "Failure") {
      const latest = yield* research.getRun(input.notebookID, run.id)
      if (latest.status === "interrupted") return latest
      return yield* unavailable()
    }
    yield* execution.wake(run.sessionID)
    return run
  })
})
