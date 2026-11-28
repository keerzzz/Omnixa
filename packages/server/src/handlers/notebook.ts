import { ApiNotFoundError } from "@omnixa/protocol/errors"
import { NotebookService } from "@omnixa/core/session/notebook"
import { HttpApiBuilder } from "effect/http-api"
import { Effect, Layer } from "effect"
import { Api } from "../api"

const notFound = (message: string) => new ApiNotFoundError({ name: "NotFoundError", data: { message } })

export const NotebookHandler = HttpApiBuilder.group(Api, "notebook", (handlers) =>
  Effect.gen(function* () {
    const notebooks = yield* NotebookService.Service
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
  }),
).pipe(Layer.provide(NotebookService.layer))
