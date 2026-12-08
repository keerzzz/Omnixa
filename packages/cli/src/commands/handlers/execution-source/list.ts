import { Omnixa } from "@omnixa/client"
import { Service } from "@omnixa/client/effect/service"
import { Effect, Option } from "effect"
import { EOL } from "node:os"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { ServerConnection } from "../../../services/server-connection"

export default Runtime.handler(
  Commands.commands["execution-source"].commands.list,
  Effect.fn("cli.execution-source.list")(function* (input) {
    const server = yield* ServerConnection.resolve({
      server: Option.getOrUndefined(input.server),
      standalone: input.standalone,
    })
    const client = Omnixa.make({
      baseUrl: server.endpoint.url,
      headers: Service.headers(server.endpoint),
    })
    const response = yield* Effect.promise(() =>
      client["server.executionSource"].list({ location: { directory: process.cwd() } }),
    )
    if (input.format === "json") {
      process.stdout.write(JSON.stringify(response.data, null, 2) + EOL)
      return
    }
    const lines = response.data.map((entry) => {
      const status =
        entry.availability.status === "ready" ? "ready" : `${entry.availability.status}: ${entry.availability.reason}`
      const version = entry.cliVersion ?? entry.sdkVersion ?? "-"
      return `${entry.id}\t${entry.enabled ? "enabled" : "disabled"}\t${status}\t${version}`
    })
    if (lines.length > 0) process.stdout.write(lines.join(EOL) + EOL)
  }),
)
