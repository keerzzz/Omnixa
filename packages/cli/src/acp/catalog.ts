import type { OmnixaClient, OmnixaEvent } from "@omnixa/client/effect"
import type { Agent } from "@omnixa/schema/agent"
import type { Command } from "@omnixa/schema/command"
import { Model } from "@omnixa/schema/model"
import type { ModelGroup } from "@omnixa/schema/model-group"
import type { ProductMode } from "@omnixa/schema/product-mode"
import { Provider } from "@omnixa/schema/provider"
import type { Session } from "@omnixa/schema/session"
import { FSUtil } from "@omnixa/util/fs-util"
import { Cause, Deferred, Effect, Exit, Schedule, Semaphore, Stream, SubscriptionRef } from "effect"
import { ACPError } from "./error"

export const builtinCommands = new Map([
  ["compact", { description: "Compact the session", start: "compaction" as const }],
])

export type Catalog = {
  readonly models: ReadonlyArray<Model.Info>
  readonly defaultModel: Model.Selection
  readonly groups?: ReadonlyArray<ModelGroup.Current>
  readonly modes: ReadonlyArray<{
    id: Agent.ID
    name: string
    description?: string
    ordinaryModes?: ReadonlyArray<ProductMode.ID>
  }>
  readonly defaultModeID: Agent.ID
  readonly executors?: ReadonlyArray<{
    id: Agent.ID
    name: string
    description?: string
    model?: Model.Selection
    ordinaryModes?: ReadonlyArray<ProductMode.ID>
  }>
  readonly commands: ReadonlyArray<Command.Info>
}

export function findModel(models: ReadonlyArray<Model.Info>, ref: Model.Selection) {
  if (Model.Selection.isGroup(ref)) return
  return models.find((model) => model.providerID === ref.providerID && model.id === ref.id)
}

export interface Interface {
  readonly get: (cwd: string, bindings?: Session.Info["modelBindings"]) => Effect.Effect<Catalog, ACPError.CatalogError>
  readonly reload: (cwd: string, bindings?: Session.Info["modelBindings"]) => Effect.Effect<void, ACPError.CatalogError>
  readonly changes: (
    cwd: string,
    bindings?: Session.Info["modelBindings"],
  ) => Stream.Stream<Catalog, ACPError.CatalogError>
}

type Entry = {
  readonly cwd: string
  readonly bindings?: Session.Info["modelBindings"]
  readonly catalog: SubscriptionRef.SubscriptionRef<Catalog>
  readonly lock: Semaphore.Semaphore
  requestedGeneration: number
  loadedGeneration: number
}

const reloadOn = new Set<OmnixaEvent["type"]>(["model.updated", "agent.updated", "command.updated"])

export const make = Effect.fnUntraced(function* (client: OmnixaClient) {
  const scope = yield* Effect.scope
  const entries = new Map<string, Deferred.Deferred<Entry, ACPError.CatalogError>>()
  const connected = yield* Deferred.make<void>()

  // Requests queued behind a running load share the next one.
  const reload = (entry: Entry) =>
    Effect.suspend(() => {
      const target = ++entry.requestedGeneration
      return entry.lock.withPermit(
        Effect.suspend(() => {
          if (entry.loadedGeneration >= target) return Effect.void
          const generation = entry.requestedGeneration
          return load(client, entry.cwd, entry.bindings).pipe(
            Effect.flatMap((next) => SubscriptionRef.set(entry.catalog, next)),
            Effect.ignore,
            Effect.andThen(
              Effect.sync(() => {
                entry.loadedGeneration = generation
              }),
            ),
          )
        }),
      )
    })

  // Subscribe before the first read so an update between the read and the subscription is not lost.
  yield* client.event.subscribe().pipe(
    Stream.runForEach((event) => {
      if (event.type === "server.connected") return Deferred.succeed(connected, undefined)
      if (!reloadOn.has(event.type)) return Effect.void
      const directory = event.location?.directory
      return Effect.forEach(
        [...entries.values()],
        (entry) =>
          Deferred.await(entry).pipe(
            Effect.flatMap((loaded) =>
              directory === undefined || FSUtil.resolve(loaded.cwd) === FSUtil.resolve(directory)
                ? reload(loaded)
                : Effect.void,
            ),
            Effect.ignore,
            Effect.forkIn(scope),
          ),
        { discard: true },
      )
    }),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logWarning("ACP catalog event stream failed", cause),
    ),
    Effect.ensuring(Deferred.succeed(connected, undefined)),
    Effect.forkScoped,
  )

  const create = Effect.fnUntraced(function* (cwd: string, bindings?: Session.Info["modelBindings"]) {
    yield* Deferred.await(connected)
    return {
      cwd,
      bindings,
      catalog: yield* SubscriptionRef.make<Catalog>(yield* load(client, cwd, bindings)),
      lock: Semaphore.makeUnsafe(1),
      requestedGeneration: 0,
      loadedGeneration: 0,
    } satisfies Entry
  })

  const entry = (cwd: string, bindings?: Session.Info["modelBindings"]) =>
    Effect.suspend(() => {
      const key = JSON.stringify([
        FSUtil.resolve(cwd),
        Object.entries(bindings ?? {}).toSorted(([left], [right]) => left.localeCompare(right)),
      ])
      const cached = entries.get(key)
      if (cached) return Deferred.await(cached)
      const loading = Deferred.makeUnsafe<Entry, ACPError.CatalogError>()
      entries.set(key, loading)
      return create(cwd, bindings && structuredClone(bindings)).pipe(
        Effect.onExit((exit) => {
          if (Exit.isFailure(exit)) entries.delete(key)
          return Deferred.done(loading, exit)
        }),
        Effect.forkIn(scope),
        Effect.andThen(Deferred.await(loading)),
      )
    })

  return {
    get: Effect.fnUntraced(function* (cwd: string, bindings?: Session.Info["modelBindings"]) {
      const loaded = yield* entry(cwd, bindings)
      return yield* SubscriptionRef.get(loaded.catalog)
    }),
    reload: Effect.fn("cli.acp.catalog.reload")(function* (cwd: string, bindings?: Session.Info["modelBindings"]) {
      yield* reload(yield* entry(cwd, bindings))
    }),
    changes: (cwd: string, bindings?: Session.Info["modelBindings"]) =>
      Stream.unwrap(entry(cwd, bindings).pipe(Effect.map((loaded) => SubscriptionRef.changes(loaded.catalog)))),
  } satisfies Interface
})

const poll = Schedule.spaced("25 millis").pipe(Schedule.upTo({ duration: "5 seconds" }))

// A cold Location lists no plugins until activation finishes, and providers may still discover models after that.
const load = Effect.fn("cli.acp.catalog.load")(function* (
  client: OmnixaClient,
  cwd: string,
  bindings?: Session.Info["modelBindings"],
) {
  yield* client.plugin
    .list({ location: { directory: cwd } })
    .pipe(Effect.repeat({ until: (plugins) => plugins.data.length > 0, schedule: poll }), Effect.ignore)
  return yield* read(client, cwd, bindings).pipe(
    Effect.retry({ while: (error) => error._tag === "ACPCatalogNotReadyError", schedule: poll }),
  )
})

const read = Effect.fnUntraced(function* (client: OmnixaClient, cwd: string, bindings?: Session.Info["modelBindings"]) {
  const location = { directory: cwd }
  const [modelResult, defaultResult, agentResult, commandResult] = yield* Effect.all(
    [
      Effect.all(
        [
          client.model
            .list({ location })
            .pipe(Effect.map((result) => result.data.filter((model) => !bindings?.[model.providerID]))),
          ...Object.entries(bindings ?? {}).map(([providerID, connection]) =>
            client.model.list({ location, scope: { providerID: Provider.ID.make(providerID), connection } }).pipe(
              Effect.map((result) => result.data),
              Effect.orElseSucceed(() => []),
            ),
          ),
        ],
        { concurrency: "unbounded" },
      ),
      client.model.group.definition.get({ location }),
      client.agent.list({ location }),
      client.command.list({ location }),
    ],
    { concurrency: "unbounded" },
  ).pipe(Effect.mapError((cause) => new ACPError.CatalogLoadError({ cause })))
  const models = modelResult.flat().filter((model) => model.enabled)
  const configured = defaultResult.data.defaultSelection
  const preferred =
    configured && !Model.Selection.isGroup(configured)
      ? { ...configured, ...(bindings?.[configured.providerID] ? { connection: bindings[configured.providerID] } : {}) }
      : configured
  // The parallel default read can name a model missing from this list.
  const physical = preferred && !Model.Selection.isGroup(preferred) ? findModel(models, preferred) : models[0]
  const defaultModel =
    preferred && (Model.Selection.isGroup(preferred) || physical || Object.keys(bindings ?? {}).length > 0)
      ? preferred
      : physical &&
        Model.DirectSelection.make({
          providerID: physical.providerID,
          id: physical.id,
          variant: physical.variants.find((variant) => variant.id === "default")?.id,
          ...(bindings?.[physical.providerID] ? { connection: bindings[physical.providerID] } : {}),
        })
  if (!defaultModel) return yield* new ACPError.CatalogNotReadyError({ reason: "models" })
  const agents = agentResult.data.filter((agent) => agent.mode !== "subagent" && !agent.hidden)
  // Core lists its resolved default agent first, the same one a new session runs.
  const defaultAgent = agents[0]
  if (!defaultAgent) return yield* new ACPError.CatalogNotReadyError({ reason: "agents" })
  return {
    models,
    defaultModel,
    groups: defaultResult.data.effective,
    modes: agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      description: agent.description,
      ordinaryModes: agent.ordinaryModes,
    })),
    defaultModeID: defaultAgent.id,
    executors: agentResult.data
      .filter((agent) => agent.id !== "meta" && agent.mode !== "primary" && !agent.hidden)
      .map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: agent.description,
        model: agent.model,
        ordinaryModes: agent.ordinaryModes,
      })),
    commands: commandResult.data.filter((command) => !builtinCommands.has(command.name)),
  } satisfies Catalog
})

export * as ACPCatalog from "./catalog"
