import { makeNotebookSubmission } from "@omnixa/core/session/notebook-submit"
import { ApiNotFoundError, ConflictError, InvalidRequestError } from "@omnixa/protocol/errors"
import { WorkspaceRouteContext } from "@omnixa/protocol/middleware/workspace-routing"
import { NotebookService } from "@omnixa/core/session/notebook"
import { NotebookResearch, NotebookResearchError } from "@omnixa/core/session/notebook-research"
import { HttpApiBuilder } from "effect/http-api"
import { Effect, Layer } from "effect"
import { Api } from "../api"
import { KBLocation } from "./kb-location"
import { locationRefForRoute } from "../middleware/workspace-routing"

const notFound = (message: string) => new ApiNotFoundError({ name: "NotFoundError", data: { message } })

const mapResearchError = (error: NotebookResearchError) => {
  if (error.reason === "notebook_missing" || error.reason === "run_missing" || error.reason === "source_missing") {
    return notFound(error.message)
  }
  if (
    error.reason === "conflicting_intent" ||
    error.reason === "not_completed" ||
    error.reason === "already_saved" ||
    error.reason === "stale_preview" ||
    error.reason === "title_conflict"
  ) {
    return new ConflictError({ message: error.message, resource: "notebook_research" })
  }
  return new InvalidRequestError({ message: error.message, kind: error.reason })
}

export const NotebookHandler = HttpApiBuilder.group(Api, "notebook", (handlers) =>
  Effect.gen(function* () {
    const submitResearch = yield* makeNotebookSubmission
    const notebooks = yield* NotebookService.Service
    const research = yield* NotebookResearch.Service
    const withKB = yield* KBLocation.make()
    const requireNotebook = (id: Parameters<NotebookService.Interface["getNotebook"]>[0]) =>
      notebooks
        .getNotebook(id)
        .pipe(Effect.flatMap((nb) => (nb ? Effect.succeed(nb) : Effect.fail(notFound(`Notebook ${id} not found`)))))

    return handlers
      .handle("notebook.list", () => notebooks.listNotebooks())
      .handle("notebook.create", ({ payload }) => notebooks.createNotebook(payload))
      .handle("notebook.get", ({ params }) => requireNotebook(params.id))
      .handle("notebook.sources", ({ params }) =>
        requireNotebook(params.id).pipe(Effect.andThen(notebooks.listSources(params.id))),
      )
      .handle("notebook.searchSources", ({ params, query }) =>
        requireNotebook(params.id).pipe(Effect.andThen(notebooks.searchSources(params.id, query.query))),
      )
      .handle("notebook.addTextSource", ({ params, payload }) =>
        notebooks
          .addTextSource({ notebookID: params.id, ...payload })
          .pipe(
            Effect.flatMap((detail) =>
              detail ? Effect.succeed(detail) : Effect.fail(notFound(`Notebook ${params.id} not found`)),
            ),
          ),
      )
      .handle("notebook.getSource", ({ params }) =>
        notebooks
          .getSource(params.id, params.sourceID)
          .pipe(
            Effect.flatMap((detail) =>
              detail
                ? Effect.succeed(detail)
                : Effect.fail(notFound(`Source ${params.sourceID} not found in notebook ${params.id}`)),
            ),
          ),
      )
      .handle("notebook.reviseSource", ({ params, payload }) =>
        notebooks
          .reviseSource({ notebookID: params.id, sourceID: params.sourceID, ...payload })
          .pipe(
            Effect.flatMap((detail) =>
              detail
                ? Effect.succeed(detail)
                : Effect.fail(notFound(`Source ${params.sourceID} not found in notebook ${params.id}`)),
            ),
          ),
      )
      .handle("notebook.getVersion", ({ params }) =>
        notebooks
          .getVersion(params.id, params.versionID)
          .pipe(
            Effect.flatMap((version) =>
              version
                ? Effect.succeed(version)
                : Effect.fail(notFound(`Version ${params.versionID} not found in notebook ${params.id}`)),
            ),
          ),
      )
      .handle("notebook.removeSource", ({ params }) =>
        notebooks
          .removeSource(params.id, params.sourceID)
          .pipe(
            Effect.flatMap((removed) =>
              removed
                ? Effect.void
                : Effect.fail(notFound(`Source ${params.sourceID} not found in notebook ${params.id}`)),
            ),
          ),
      )
      .handle("notebook.notes", ({ params }) =>
        requireNotebook(params.id).pipe(Effect.andThen(notebooks.listNotes(params.id))),
      )
      .handle("notebook.saveNote", ({ params, payload }) =>
        notebooks
          .saveNote({ notebookID: params.id, ...payload })
          .pipe(
            Effect.flatMap((note) =>
              note ? Effect.succeed(note) : Effect.fail(notFound(`Notebook ${params.id} not found`)),
            ),
          ),
      )
      .handle("notebook.ask", ({ params, payload }) =>
        Effect.gen(function* () {
          const location = locationRefForRoute(yield* WorkspaceRouteContext)
          return yield* submitResearch({ kind: "ask", notebookID: params.id, ...payload, location }).pipe(
            Effect.mapError(mapResearchError),
          )
        }),
      )
      .handle("notebook.generateStudio", ({ params, payload }) =>
        Effect.gen(function* () {
          const location = locationRefForRoute(yield* WorkspaceRouteContext)
          return yield* submitResearch({ kind: "studio", notebookID: params.id, ...payload, location }).pipe(
            Effect.mapError(mapResearchError),
          )
        }),
      )
      .handle("notebook.runs", ({ params }) =>
        requireNotebook(params.id).pipe(Effect.andThen(research.listRuns(params.id))),
      )
      .handle("notebook.getRun", ({ params }) =>
        research
          .getRun(params.id, params.runID)
          .pipe(
            Effect.mapError((error) =>
              error.reason === "notebook_missing" || error.reason === "run_missing"
                ? notFound(error.message)
                : new InvalidRequestError({ message: error.message, kind: error.reason }),
            ),
          ),
      )
      .handle("notebook.saveArtifact", ({ params, payload }) =>
        research
          .saveArtifact({ notebookID: params.id, runID: params.runID, title: payload.title })
          .pipe(Effect.mapError(mapResearchError)),
      )
      .handle("notebook.artifacts", ({ params }) =>
        requireNotebook(params.id).pipe(Effect.andThen(research.listArtifacts(params.id))),
      )
      .handle("notebook.previewPromote", ({ params, payload }) =>
        withKB((kb) =>
          research
            .previewPromote({ notebookID: params.id, ...payload, kb })
            .pipe(
              Effect.mapError((error) =>
                error.reason === "notebook_missing" || error.reason === "source_missing"
                  ? notFound(error.message)
                  : new InvalidRequestError({ message: error.message, kind: error.reason }),
              ),
            ),
        ),
      )
      .handle("notebook.confirmPromote", ({ params, payload }) =>
        withKB((kb, baseDir) =>
          research
            .confirmPromote({ notebookID: params.id, ...payload, baseDir: baseDir(payload.scope ?? "global"), kb })
            .pipe(Effect.mapError(mapResearchError)),
        ),
      )
  }),
).pipe(Layer.provide(NotebookResearch.layer), Layer.provideMerge(NotebookService.layer))
