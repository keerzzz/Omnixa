import { Omnixa } from "@omnixa/client"
import { Service } from "@omnixa/client/effect/service"
import { Effect, Option } from "effect"
import { EOL } from "node:os"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { ServerConnection } from "../../../services/server-connection"

export default Runtime.handler(
  Commands.commands["execution-source"].commands.disable,
  Effect.fn("cli.execution-source.disable")(function* (input) {
    const server = yield* ServerConnection.resolve({
      server: Option.getOrUndefined(input.server),
      standalone: input.standalone,
    })
    const client = Omnixa.make({
      baseUrl: server.endpoint.url,
      headers: Service.headers(server.endpoint),
    })
    const response = yield* Effect.promise(() =>
      client["server.executionSource"].setEnabled({
        sourceID: input.sourceID,
        enabled: false,
        location: { directory: process.cwd() },
      }),
    )
    const entry = response.data.find((item) => item.id === input.sourceID)
    process.stdout.write(
      `Disabled execution source ${input.sourceID}${entry ? ` (${entry.availability.status})` : ""}` + EOL,
    )
  }),
)
