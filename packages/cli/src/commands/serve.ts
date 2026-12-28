import { Schema } from "effect"
import { Flag, GlobalFlag } from "effect/cli"
import { Spec } from "../framework/spec"

export const PrintLogs = GlobalFlag.Setting("print-logs")({
  flag: Flag.Boolean("print-logs").pipe(
    Flag.withDescription("Print logs to stderr (server logs require --standalone)"),
    Flag.withDefault(false),
  ),
})

export const Serve = Spec.make("serve", {
  description: "Start the v2 API and web server",
  params: {
    hostname: Flag.String("hostname").pipe(Flag.optional),
    port: Flag.Int("port").pipe(Flag.optional),
    cors: Flag.String("cors").pipe(
      Flag.withSchema(Schema.NonEmptyString),
      Flag.withDescription("Additional allowed CORS origin (repeat for multiple origins)"),
      Flag.atLeast(0),
    ),
    service: Flag.Boolean("service").pipe(Flag.withDefault(false)),
    stdio: Flag.Boolean("stdio").pipe(Flag.withDefault(false)),
  },
})
