export * as ExecutionSourcePlugin from "./execution-source.js"

import { Effect } from "effect"
import { AcpExecutionSource } from "../execution-source/acp.js"
import { ExecutionSourceBuiltins } from "../execution-source/builtins.js"
import { ExecutionSourceRegistry } from "../execution-source/registry.js"
import { Producer } from "./service.js"

export const Plugin = {
  id: "builtin.execution-sources",
  effect: () =>
    Effect.gen(function* () {
      const registry = yield* ExecutionSourceRegistry.Service
      yield* registry
        .register({
          pluginID: "builtin",
          contribution: ExecutionSourceBuiltins.builtinOmnixaContribution(),
          producer: new Producer(ExecutionSourceBuiltins.BUILTIN_PRODUCERS.omnixa),
          activationRevision: "builtin-v2",
        })
        .pipe(Effect.ignore)
      yield* registry
        .register({
          pluginID: "builtin",
          contribution: ExecutionSourceBuiltins.claudeCodeContribution(),
          producer: new Producer(ExecutionSourceBuiltins.BUILTIN_PRODUCERS.claudeCode),
          activationRevision: "builtin-v2",
        })
        .pipe(Effect.ignore)
      yield* registry
        .register({
          pluginID: "builtin",
          contribution: ExecutionSourceBuiltins.codexContribution(),
          producer: new Producer(ExecutionSourceBuiltins.BUILTIN_PRODUCERS.codex),
          activationRevision: "builtin-v2",
        })
        .pipe(Effect.ignore)
      for (const id of ["agy", "opencode"] as const) {
        yield* registry
          .register({
            pluginID: "builtin",
            contribution: AcpExecutionSource.contribution(id),
            producer: new Producer({ id: `builtin:${id}`, revision: `acp-1-${AcpExecutionSource.versions[id]}` }),
            activationRevision: "builtin-v2",
          })
          .pipe(Effect.ignore)
      }
    }),
} as const
