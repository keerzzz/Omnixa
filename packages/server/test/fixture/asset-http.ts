import { mkdir } from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { LanguageModel, LLMClient } from "@omnixa/ai"
import { OpenAIChat } from "@omnixa/ai/protocols"
import { Auth } from "@omnixa/ai/route"
import { TestLLM } from "@omnixa/ai/testing"
import { Bus } from "@omnixa/core/bus"
import { Credential } from "@omnixa/core/credential"
import { Database } from "@omnixa/core/database/database"
import { LayerNodePlatform } from "@omnixa/core/effect/app-node-platform"
import { Environment } from "@omnixa/core/environment/index"
import { Watcher } from "@omnixa/core/filesystem/watcher"
import { Location } from "@omnixa/core/location"
import { LocationServiceMap } from "@omnixa/core/location-services"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { ApprovalPresence } from "@omnixa/core/permission/approval-presence"
import { Plugin } from "@omnixa/core/plugin"
import { SessionShareV2 } from "@omnixa/core/session/share-v2"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SessionInbox } from "@omnixa/core/session/inbox"
import { SessionTask } from "@omnixa/core/session/task"
import { ScheduleExecution } from "@omnixa/core/session/schedule-execution"
import { ScheduleService } from "@omnixa/core/session/schedule-service"
import { Session } from "@omnixa/core/session"
import { SessionInputResult } from "@omnixa/core/session/input-result"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionRunnerModel } from "@omnixa/core/session/runner/model"
import { Global } from "@omnixa/util/global"
import { Cause, Context, Effect, Layer, Option, Schema, Stream } from "effect"
import { HttpEffect, HttpMiddleware, HttpRouter, HttpServer, HttpServerRequest } from "effect/http"
import { initRepo } from "../../../core/test/fixture/git"
import { tempGlobalLayer } from "../../../core/test/fixture/global"
import { tmpdirScoped } from "../../../core/test/fixture/tmpdir"
import { useOfflineCatalog } from "../../../core/test/fixture/models"
import { pollWithTimeout } from "../../../core/test/lib/effect"
import { isAllowedCorsOrigin } from "../../src/cors"
import { locationRefForRoute } from "../../src/middleware/workspace-routing"
import { ManagedPolicy } from "@omnixa/core/managed-policy"
import type { PackageAuthority } from "../../src/package-grant"
import type { ManagementRead } from "../../src/management-read"
import type { ManagementExecution } from "../../src/management-execution"
import { createRoutes } from "../../src/routes"

// Share only real HTTP/runtime bootstrapping. Asset schemas, native readers and assertions stay with each suite.
export const setup = Effect.fnUntraced(function* (input: {
  policy?: ManagedPolicy.Interface
  packages?: (directory: string, other: string) => PackageAuthority["Service"]
  management?: (directory: string, other: string) => ManagementRead["Service"]
  execution?: (directory: string, other: string) => ManagementExecution["Service"]
  prefix: string
  assetDirectory: string
  model: Model.Ref
  files: readonly { relativePath: string; content: string }[]
  prepare?: (directory: string) => Promise<void>
  /**
   * A caller-owned project path to create instead of a fresh `<tmp>/project`. The parent must exist; the project
   * path must not. The comparison `other` directory and fixture configuration stay in the temporary directory.
   */
  directory?: string
  /** Open an isolated, caller-owned snapshot instead of a fresh in-memory database. */
  databasePath?: string
  watcher?: Layer.Layer<Watcher.Service>
  /** Send to a receiver owned by the test using the production HTTP transport. */
  loopbackPort?: number
  /** Apply the production Fetch entry's CORS policy for a browser-facing listener. */
  browserCors?: true
  /** Use the real SessionRunnerModel, ModelResolver, and LLMClient instead of the TestLLM route seam. */
  runtimeModel?: true
  /** Register the fixture's selected model in the Location-scoped offline catalog. */
  offlineModel?: true
}) {
  const temporary = yield* tmpdirScoped(input.prefix)
  const directory = input.directory ?? path.join(temporary.path, "project")
  const other = path.join(temporary.path, "other")
  yield* Effect.promise(() =>
    Promise.all([
      // Non-recursive mkdir rejects a pre-existing project before the fixture writes assets.
      input.directory === undefined
        ? mkdir(path.join(directory, input.assetDirectory), { recursive: true })
        : mkdir(directory),
      mkdir(path.join(other, input.assetDirectory), { recursive: true }),
    ]),
  )
  if (input.directory !== undefined)
    yield* Effect.promise(() => mkdir(path.join(directory, input.assetDirectory), { recursive: true }))
  yield* Effect.forEach(input.files, (file) =>
    Effect.promise(() => Bun.write(path.join(directory, input.assetDirectory, file.relativePath), file.content)),
  )
  const prepare = input.prepare
  if (prepare) yield* Effect.promise(() => prepare(directory))
  const llm = Context.get(yield* Layer.build(TestLLM.testLayer()), TestLLM.Test)
  const context = yield* Layer.build(
    createRoutes(
      {
        password: "secret",
        app: { version: "test" },
        database: { path: input.databasePath ?? ":memory:" },
        events: { persist: true },
        config: { directory: path.join(temporary.path, "config"), project: true, content: "{}" },
        models: { fetch: false },
        fs: { filewatcher: true },
      },
      () => [],
      [
        Global.node.replace(tempGlobalLayer),
        ...(input.policy ? [ManagedPolicy.node.replace(Layer.succeed(ManagedPolicy.Service, input.policy))] : []),
        ...(input.watcher ? [Watcher.node.replace(input.watcher)] : []),
        ...(input.runtimeModel === true || input.loopbackPort !== undefined
          ? []
          : [LayerNodePlatform.llmClient.replace(Layer.succeed(LLMClient.Service, llm))]),
        ...(input.runtimeModel === true
          ? []
          : [
              SessionRunnerModel.node.replace(
                Layer.succeed(SessionRunnerModel.Service, {
                  resolve: () =>
                    Effect.succeed(
                      SessionRunnerModel.resolved(
                        LanguageModel.make({
                          id: input.model.id,
                          provider: input.model.providerID,
                          route:
                            input.loopbackPort === undefined
                              ? OpenAIChat.route
                              : OpenAIChat.route.with({
                                  auth: Auth.none,
                                  endpoint: { baseURL: `http://127.0.0.1:${input.loopbackPort}/v1` },
                                }),
                        }),
                        {
                          capabilities: { tools: true, input: ["text"], output: ["text"] },
                          cost: [],
                          limit: { context: 200_000, output: 32_000 },
                        },
                      ),
                    ),
                }),
              ),
            ]),
      ],
      input.packages?.(directory, other),
      input.management?.(directory, other),
      input.execution?.(directory, other),
    ).pipe(Layer.provide(HttpServer.layerServices)),
  )
  const router = Context.get(context, HttpRouter.HttpRouter)
    .asHttpEffect()
    .pipe(
      Effect.tapCause((cause) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest
          console.error(
            "ASSET_HTTP_HANDLER_CAUSE " +
              JSON.stringify({ method: request.method, url: request.url, cause: Cause.pretty(cause) }),
          )
        }),
      ),
    )
  // A browser-facing listener adds the product's CORS policy in the same pipeline position the Fetch entry uses, so
  // the fixture and the product answer a preflight request the same way. The router keeps this fixture's own context,
  // which is what lets a test read the same Sessions the listener writes.
  const handler = input.browserCors
    ? router.pipe(
        HttpMiddleware.cors({ allowedOrigins: (origin) => isAllowedCorsOrigin(origin), maxAge: 86_400 }),
        HttpEffect.toWebHandlerWith(context),
      )
    : router.pipe(HttpEffect.toWebHandlerWith(context))
  const locations = Context.get(context, LocationServiceMap.Service)
  const local = yield* locations.contextEffect(locationRefForRoute({ directory }))
  yield* Plugin.awaitActivation.pipe(Effect.provideContext(local))
  const offlineModel = {
    info: Provider.Info.make({
      ...Provider.Info.empty(input.model.providerID),
      activation: "enabled",
      package: "@omnixa/ai/providers/openai/responses",
    }),
    models: [Model.Info.default(input.model.providerID, input.model.id)],
  }
  const registerOfflineModelAt = (target: string) =>
    Effect.gen(function* () {
      const targetContext = yield* locations.contextEffect(locationRefForRoute({ directory: target }))
      yield* useOfflineCatalog([offlineModel]).pipe(Effect.provideContext(targetContext))
    })
  if (input.offlineModel === true) yield* registerOfflineModelAt(directory)
  const second = yield* locations.contextEffect(locationRefForRoute({ directory: other }))
  yield* Plugin.awaitActivation.pipe(Effect.provideContext(second))
  const request = (
    route: string,
    options: {
      body?: unknown
      directory?: string
      authenticated?: boolean
      method?: "GET" | "POST" | "PATCH" | "DELETE"
    } = {},
  ) =>
    Effect.promise(async () => {
      const url = new URL(route, "http://omnixa.local")
      url.searchParams.set(
        route.startsWith("/api/") ? "location[directory]" : "directory",
        options.directory ?? directory,
      )
      const request = new Request(url, {
        method: options.method ?? (options.body === undefined ? "GET" : "POST"),
        headers: {
          "content-type": "application/json",
          ...(options.authenticated === false ? {} : { authorization: `Basic ${btoa("omnixa:secret")}` }),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      })
      const response = await handler(request)
      if (response.status >= 500)
        console.error(
          "ASSET_HTTP_FAILURE " +
            JSON.stringify({
              method: request.method,
              url: request.url,
              status: response.status,
              body: await response.clone().text(),
            }),
        )
      return response
    })
  return {
    directory,
    other,
    local,
    locations,
    registerOfflineModelAt,
    llm,
    handler,
    request,
    global: Context.get(context, Global.Service),
    approvalPresence: Context.get(context, ApprovalPresence.Service),
    credentials: Context.get(context, Credential.Service),
    sessions: Context.get(context, Session.Service),
    compositions: Context.get(context, SessionComposition.Service),
    inbox: Context.get(context, SessionInbox.Service),
    tasks: Context.get(context, SessionTask.Service),
    schedules: Context.get(context, ScheduleService.Service),
    scheduleExecution: Context.get(context, ScheduleExecution.Service),
    share: Context.get(context, SessionShareV2.Service),
    bus: Context.get(context, Bus.Service),
    database: Context.get(context, Database.Service),
  }
})

export type WatchedSubscription = {
  generation: number
  location: Location.Ref | undefined
  input: Watcher.WatchInput
}

export type WatchObservation =
  | { phase: "acquire-request" | "ready" | "release"; subscription: WatchedSubscription }
  | { phase: "event"; subscription: WatchedSubscription; update: Watcher.Update }

export function observeWatchers(onObservation?: (observation: WatchObservation) => void) {
  const sequence = { value: 0 }
  const active = new Set<WatchedSubscription>()
  const events: { subscription: WatchedSubscription; update: Watcher.Update }[] = []
  const layer = Layer.effect(
    Watcher.Service,
    Effect.gen(function* () {
      const service = yield* Watcher.Service
      return Watcher.Service.of({
        subscribe: (input, onReady) =>
          Effect.gen(function* () {
            // Capture the caller before the stream moves into its consumer fiber.
            const caller = Option.getOrUndefined(yield* Effect.serviceOption(Location.Service))
            const subscription: WatchedSubscription = {
              generation: ++sequence.value,
              location: caller
                ? Location.Ref.make({ directory: caller.directory, workspaceID: caller.workspaceID })
                : undefined,
              input,
            }
            yield* Effect.sync(() => onObservation?.({ phase: "acquire-request", subscription }))
            const stream = yield* service.subscribe(
              input,
              (onReady ?? Effect.void).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    active.add(subscription)
                    onObservation?.({ phase: "ready", subscription })
                  }),
                ),
              ),
            )
            return stream.pipe(
              Stream.tap((update) =>
                Effect.sync(() => {
                  events.push({ subscription, update })
                  onObservation?.({ phase: "event", subscription, update })
                }),
              ),
              Stream.ensuring(
                Effect.sync(() => {
                  active.delete(subscription)
                  onObservation?.({ phase: "release", subscription })
                }),
              ),
            )
          }),
      })
    }),
  ).pipe(Layer.provide(Watcher.layer().pipe(Layer.provide(Watcher.nativeLayer))))
  return { layer, active, events }
}

export const contextResponse = Schema.Struct({ data: Schema.Array(SessionMessage.Info) })
export const promptResponse = Schema.Struct({ data: Schema.Struct({ id: SessionMessage.ID }) })

export async function prepareProject(directory: string) {
  await initRepo(directory)
  await Promise.all(
    ["first", "second"].map((name) => mkdir(path.join(directory, "packages", name), { recursive: true })),
  )
}

export const isDirectory = (environment: Environment.Interface, root: string) =>
  environment.files.stat(root).pipe(
    Effect.map((info) => info.type === "directory"),
    Effect.catchTag("Environment.NotFound", () => Effect.succeed(false)),
  )

export function completedProposalTool(messages: readonly SessionMessage.Info[], id: string, name: string) {
  const tool = messages
    .flatMap((message) => (message.type === "assistant" ? message.content.filter((part) => part.type === "tool") : []))
    .find((part) => part.id === id && part.name === name)
  if (!tool) throw new Error("Proposer Tool result missing")
  if (tool.state.status === "error")
    throw new Error(`Proposer Tool failed (${tool.state.error.type}): ${tool.state.error.message}`)
  if (tool.state.status !== "completed") throw new Error(`Proposer Tool is ${tool.state.status}`)
  return {
    input: tool.state.input,
    metadata: tool.state.metadata,
  }
}

export const readBody = (response: Response, label?: string) =>
  Effect.gen(function* () {
    const failure =
      response.status === 200
        ? undefined
        : label
          ? `${label} returned HTTP ${response.status}: ${yield* Effect.promise(() => response.clone().text())}`
          : yield* Effect.promise(() => response.clone().text())
    expect(response.status, failure).toBe(200)
    return yield* Effect.promise<unknown>(() => response.json())
  })

export const awaitInputCompletion = (
  fixture: { readonly database: Database.Interface },
  sessionID: Session.ID,
  inputID: SessionMessage.ID,
  message: string,
) =>
  pollWithTimeout(
    SessionInputResult.read(fixture.database.db, { sessionID, inputID }).pipe(
      Effect.flatMap((result) => {
        if (result.status === "failed" || result.status === "interrupted")
          return Effect.fail(new Error(message + ": " + result.status))
        return Effect.succeed(result.status === "completed" ? result : undefined)
      }),
    ),
    message,
    "10 seconds",
  )

export * as AssetHttpFixture from "./asset-http"
