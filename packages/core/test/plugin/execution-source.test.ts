import { expect } from "bun:test"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { ExecutionSourceBuiltins } from "@omnixa/core/execution-source/builtins"
import { ExecutionSourceRegistry } from "@omnixa/core/execution-source/registry"
import { Location } from "@omnixa/core/location"
import { Plugin } from "@omnixa/core/plugin"
import { PluginPromise } from "@omnixa/core/plugin/promise"
import { Effect } from "effect"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(PluginTestLayer)
const capabilities = ExecutionSourceBuiltins.claudeCodeContribution().capabilities
const instance = {
  id: "default",
  label: "Default",
  connection: { mode: "native_default" as const, instanceID: "default" },
  available: true,
}

it.live("Effect execution-source plugins expose explicit model discovery", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const registry = yield* ExecutionSourceRegistry.Service
    const location = yield* Location.Service
    yield* plugins.activate([
      {
        id: "effect-discovery",
        revision: "1",
        producer: new Plugin.Producer({ id: "effect-discovery", revision: "source-1" }),
        effect: (host) =>
          host.executionSource
            .register({
              localID: "source",
              id: ExecutionSource.ID.make("effect-agent"),
              name: "Effect agent",
              description: "Test source",
              kind: "external",
              capabilities,
              inspect: () =>
                Effect.succeed({
                  availability: { status: "ready" as const },
                  instances: [instance],
                  models: [],
                }),
              discover: ({ cwd, instance: selected }) =>
                Effect.succeed({
                  cliVersion: "1.2.3",
                  models: [{ id: `${selected.id}:${cwd}`, name: "Discovered model" }],
                }),
            })
            .pipe(Effect.asVoid, Effect.orDie),
      },
    ])

    const snapshot = yield* registry.discover("effect-agent", "default")
    expect(snapshot).toMatchObject({
      status: "ready",
      cliVersion: "1.2.3",
      models: [{ id: `default:${location.directory}`, name: "Discovered model" }],
    })
  }),
)

it.live("Promise execution-source plugins bridge discovery and preserve discovery errors", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const registry = yield* ExecutionSourceRegistry.Service
    let failDiscovery = false
    let discoverySignal: AbortSignal | undefined
    yield* plugins.activate([
      {
        ...PluginPromise.fromPromise({
          id: "promise-discovery",
          async setup(host) {
            await host.executionSource.register({
              localID: "source",
              id: ExecutionSource.ID.make("promise-agent"),
              name: "Promise agent",
              description: "Test source",
              kind: "external",
              capabilities,
              inspect: () => ({ availability: { status: "ready" }, instances: [instance], models: [] }),
              discover: async ({ signal }) => {
                discoverySignal = signal
                if (failDiscovery) throw new Error("timeout")
                return {
                  cliVersion: "2.3.4",
                  models: [{ id: "promise-model", name: "Promise model" }],
                }
              },
            })
          },
        }),
        revision: "1",
        producer: new Plugin.Producer({ id: "promise-discovery", revision: "source-1" }),
      },
    ])

    const snapshot = yield* registry.discover("promise-agent", "default")
    expect(snapshot).toMatchObject({
      status: "ready",
      cliVersion: "2.3.4",
      models: [{ id: "promise-model", name: "Promise model" }],
    })
    expect(discoverySignal?.aborted).toBe(false)
    failDiscovery = true
    expect(yield* registry.discover("promise-agent", "default")).toMatchObject({
      status: "stale",
      error: "timeout",
      models: [{ id: "promise-model", name: "Promise model" }],
    })
  }),
)
