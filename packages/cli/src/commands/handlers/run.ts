import { Effect, Option } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServerConnection } from "../../services/server-connection"

export default Runtime.handler(Commands.commands.run, (input) =>
  Effect.gen(function* () {
    const { runNonInteractive, runCreationConflict, reportRunError } = yield* Effect.promise(
      () => import("../../run/run"),
    )
    const creation = {
      profile: Option.getOrUndefined(input.profile),
      adoptAgent: Option.getOrUndefined(input.adoptAgent),
      session: Option.getOrUndefined(input.session),
      continue: input.continue,
      fork: input.fork,
      agent: Option.getOrUndefined(input.agent),
    }
    const conflict = runCreationConflict(creation)
    if (conflict) {
      yield* Effect.sync(() => reportRunError(input, conflict))
      return
    }
    const separator = process.argv.indexOf("--", 2)
    const server = yield* ServerConnection.resolve({
      server: Option.getOrUndefined(input.server),
      standalone: input.standalone,
    })
    yield* Effect.promise(() =>
      runNonInteractive({
        server,
        message: [...input.message, ...(separator === -1 ? [] : process.argv.slice(separator + 1))],
        continue: input.continue,
        session: Option.getOrUndefined(input.session),
        fork: input.fork,
        model: Option.getOrUndefined(input.model),
        source: Option.getOrUndefined(input.source),
        externalModel: Option.getOrUndefined(input.externalModel),
        instance: Option.getOrUndefined(input.instance),
        agent: Option.getOrUndefined(input.agent),
        profile: creation.profile,
        adoptAgent: creation.adoptAgent,
        format: input.format,
        file: [...input.file],
        title: Option.getOrUndefined(input.title),
        thinking: input.thinking,
        auto: input.auto || input.yolo || input.dangerouslySkipPermissions,
      }),
    )
  }),
)
