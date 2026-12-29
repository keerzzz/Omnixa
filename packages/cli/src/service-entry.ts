#!/usr/bin/env bun

import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { ensurePluginRuntime } from "@omnixa/plugin/runtime"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Global } from "@omnixa/util/global"
import { Observability } from "@omnixa/util/observability"
import { Cause, Effect } from "effect"
import { Command } from "effect/cli"
import { getErrorReported } from "effect/Runtime"
import runServe from "./commands/handlers/serve"
import { PrintLogs, Serve } from "./commands/serve"
import { CpuProfile } from "./cpu-profile"
import { Heap } from "./heap"
import { OMNIXA_ARTIFACT, OMNIXA_CHANNEL, OMNIXA_VERSION } from "./version"

ensurePluginRuntime()

const serve = Serve.spec.pipe(
  Command.withHandler((input) =>
    Effect.gen(function* () {
      if (yield* PrintLogs) process.env.OMNIXA_PRINT_LOGS = "1"
      return yield* runServe(input)
    }),
  ),
)
const service = Command.make("omnixa-service").pipe(
  Command.withDescription("Omnixa background service"),
  Command.withSubcommands([serve]),
  Command.withGlobalFlags([PrintLogs]),
)

Effect.gen(function* () {
  yield* Heap.listen
  yield* CpuProfile.listen
  yield* Command.run(service, { version: OMNIXA_VERSION })
}).pipe(
  Effect.catchCause((cause) =>
    Effect.logError("service process failed", { cause }).pipe(Effect.andThen(Effect.failCause(cause))),
  ),
  Effect.annotateLogs({ role: "cli" }),
  Effect.provide(LayerNode.compile(Global.node)),
  Effect.provide(
    Observability.layer({
      endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
      headers: process.env.OTEL_EXPORTER_OTLP_HEADERS,
      client: process.env.OMNIXA_CLIENT ?? OMNIXA_ARTIFACT,
      version: OMNIXA_VERSION,
      channel: OMNIXA_CHANNEL,
    }),
  ),
  Effect.provide(NodeServices.layer),
  Effect.scoped,
  Effect.tap(() => Effect.sync(() => process.exit(process.exitCode ?? 0))),
  // The launcher captures stderr for startup diagnostics and reserves stdout for the stdio handshake.
  Effect.tapCause((cause) =>
    Effect.sync(() => {
      if (Cause.hasInterruptsOnly(cause)) return
      if (!getErrorReported(Cause.squash(cause))) return
      process.stderr.write(Cause.pretty(cause) + "\n")
    }),
  ),
  NodeRuntime.runMain({ disableErrorReporting: true }),
)
