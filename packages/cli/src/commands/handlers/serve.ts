import { Effect, Option } from "effect"
import type { Input } from "../../framework/runtime"
import { ServerProcess } from "../../server-process"
import type { Serve } from "../serve"

export default Effect.fnUntraced(function* (input: Input<typeof Serve>) {
  if (input.service && input.stdio) return yield* Effect.fail(new Error("--service and --stdio cannot be combined"))
  return yield* ServerProcess.run({
    mode: input.service ? "service" : input.stdio ? "stdio" : "default",
    hostname: Option.getOrUndefined(input.hostname),
    port: Option.getOrUndefined(input.port),
    cors: input.cors.length > 0 ? input.cors : undefined,
  })
})
