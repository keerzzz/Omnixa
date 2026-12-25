import path from "node:path"
import { mkdir } from "node:fs/promises"
import { expect } from "bun:test"
import { createServer } from "node:http"
import { NodeFileSystem, NodeHttpServer } from "@effect/platform-node"
import { Omnixa } from "@omnixa/client/effect"
import { Session } from "@omnixa/core/session"
import { Credential } from "@omnixa/schema/credential"
import type { PromptInput } from "@omnixa/schema/prompt-input"
import { Provider } from "@omnixa/schema/provider"
import { ProviderDefinition } from "@omnixa/schema/provider-definition"
import { ProviderDiscovery } from "@omnixa/schema/provider-discovery"
import { Integration } from "@omnixa/schema/integration"
import { Agent } from "@omnixa/schema/agent"
import { Model } from "@omnixa/schema/model"
import { SessionMessage } from "@omnixa/schema/session-message"
import { AbsolutePath } from "@omnixa/schema/schema"
import { Global } from "@omnixa/util/global"
import { Context, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpRouter, HttpServer } from "effect/http"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { awaitWithTimeout, testEffect } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"

const it = testEffect(Layer.mergeAll(FetchHttpClient.layer, NodeHttpServer.layerHttpServices, NodeFileSystem.layer))

const providerID = Provider.ID.make("p0-connection-session")
const modelID = Model.ID.make("shared")

const authorizationA = "Bearer p0-account-a"
const authorizationB = "Bearer p0-account-b"

const accountOf = (authorization: string | null) =>
  authorization === authorizationA ? ("A" as const) : authorization === authorizationB ? ("B" as const) : undefined

// Evidence records only the redacted account label; raw authorization headers never leave the fixture.
const generationServer = Effect.gen(function* () {
  const requests: Array<{
    path: string
    account: "A" | "B"
    model: string
    correlation?: string
    effort?: string
    image?: boolean
  }> = []
  const gates = new Map<string, { arrived: PromiseWithResolvers<void>; release: PromiseWithResolvers<void> }>()
  const listings: Array<{ path: string; account: "A" | "B" }> = []
  const rejected: Array<{ path: string; account: "unknown" }> = []
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
          const pathname = new URL(request.url).pathname
          const authorization = request.headers.get("authorization")
          const account = accountOf(authorization)
          if (!account) {
            rejected.push({ path: pathname, account: "unknown" })
            return new Response("Unknown fixture credential", { status: 401 })
          }
          if (request.method === "GET" && pathname === "/gateway/v1/models") {
            listings.push({ path: pathname, account })
            return Response.json({
              data:
                account === "A"
                  ? [
                      {
                        id: "shared",
                        metadata: { limit: { context: 128_000, output: 16_000 } },
                      },
                    ]
                  : [
                      {
                        id: "shared",
                        metadata: { limit: { context: 1_000_000, output: 128_000 } },
                      },
                      {
                        id: "b-only",
                        metadata: { limit: { context: 200_000, output: 32_000 } },
                      },
                    ],
            })
          }
          if (request.method !== "POST" || !pathname.endsWith("/chat/completions"))
            return new Response("Unexpected fixture route", { status: 404 })
          const body = Schema.decodeUnknownSync(
            Schema.Struct({
              model: Schema.String,
              stream: Schema.optional(Schema.Boolean),
              reasoning_effort: Schema.optional(Schema.String),
              messages: Schema.Array(
                Schema.Struct({
                  role: Schema.String,
                  content: Schema.optional(
                    Schema.NullOr(
                      Schema.Union([
                        Schema.String,
                        Schema.Array(
                          Schema.Struct({
                            type: Schema.String,
                            text: Schema.optional(Schema.String),
                            image_url: Schema.optional(Schema.Struct({ url: Schema.String })),
                          }),
                        ),
                      ]),
                    ),
                  ),
                }),
              ),
            }),
          )(await request.json())
          const users = body.messages.filter((message) => message.role === "user")
          const prompt = users
            .flatMap((message) =>
              typeof message.content === "string"
                ? [message.content]
                : (message.content?.flatMap((part) => part.text ?? []) ?? []),
            )
            .join("\n")
          const last = users.at(-1)?.content
          // Only an opaque marker correlates requests. The authorization header determines the account.
          const correlation = prompt.match(/fixture-request-[0-9]+/g)?.at(-1)
          requests.push({
            path: pathname,
            account,
            model: body.model,
            correlation,
            ...(body.reasoning_effort ? { effort: body.reasoning_effort } : {}),
            ...(typeof last !== "string" &&
            last?.some((part) => part.type === "image_url" && part.image_url?.url.startsWith("data:image/png;base64,"))
              ? { image: true }
              : {}),
          })
          const gate = correlation && gates.get(correlation)
          if (gate) {
            gate.arrived.resolve()
            await gate.release.promise
          }
          if (!body.stream)
            return Response.json({
              id: "p0-probe",
              object: "chat.completion",
              model: body.model,
              choices: [
                { index: 0, message: { role: "assistant", content: "answer-" + account }, finish_reason: "stop" },
              ],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            })
          const chunks = [
            {
              id: "p0",
              object: "chat.completion.chunk",
              model: body.model,
              choices: [{ index: 0, delta: { role: "assistant", content: "answer-" + account } }],
            },
            {
              id: "p0",
              object: "chat.completion.chunk",
              model: body.model,
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            },
          ]
          return new Response(
            chunks.map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n").join("") + "data: [DONE]\n\n",
            { headers: { "content-type": "text/event-stream" } },
          )
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const gate of gates.values()) gate.release.resolve()
    }),
  )
  return { server, requests, listings, rejected, gates }
})

const boot = Effect.fnUntraced(function* (directory: string) {
  const scope = yield* Scope.make()
  yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
  return yield* Effect.gen(function* () {
    const project = path.join(directory, "project")
    yield* Effect.promise(() =>
      Promise.all([
        mkdir(project, { recursive: true }),
        mkdir(path.join(directory, "config"), { recursive: true }),
        mkdir(path.join(directory, "data"), { recursive: true }),
      ]),
    )
    const context = yield* Layer.buildWithScope(
      Layer.fresh(
        createRoutes(
          {
            password: "secret",
            app: { version: "test-p0" },
            database: { path: path.join(directory, "data", "p0.sqlite") },
            config: { directory: path.join(directory, "config"), project: false },
            models: { fetch: false },
            events: { persist: true },
            fs: { filewatcher: false },
          },
          () => [],
          [
            Global.node.replace(
              Global.layerWith({
                home: directory,
                data: path.join(directory, "data"),
                config: path.join(directory, "config"),
                cache: path.join(directory, "cache"),
                state: path.join(directory, "state"),
                tmp: path.join(directory, "tmp"),
                bin: path.join(directory, "bin"),
                log: path.join(directory, "log"),
                repos: path.join(directory, "repos"),
              }),
            ),
          ],
        ).pipe(Layer.provide(NodeHttpServer.layerHttpServices)),
      ),
      scope,
    )
    const native = createServer()
    const server = yield* NodeHttpServer.make(() => native, { host: "127.0.0.1", port: 0 })
    yield* Effect.addFinalizer(() => Effect.sync(() => native.closeAllConnections()))
    yield* server
      .serve(Context.get(context, HttpRouter.HttpRouter).asHttpEffect())
      .pipe(Effect.provide(NodeHttpServer.layerHttpServices))
    const http = yield* HttpClient.HttpClient
    const client = yield* Omnixa.make({ baseUrl: HttpServer.formatAddress(server.address) }).pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        http.pipe(
          HttpClient.mapRequest((request) =>
            HttpClientRequest.setHeader(request, "authorization", "Basic " + btoa("omnixa:secret")),
          ),
        ),
      ),
    )
    const location = { directory: AbsolutePath.make(project) }
    const save = Effect.fnUntraced(function* (
      providerID: Provider.ID,
      submissionID: string,
      patch: Schema.Codec.Encoded<typeof ProviderDefinition.Patch>,
      credential: Schema.Codec.Encoded<typeof ProviderDefinition.CredentialAction>,
      scoped?: Pick<Schema.Codec.Encoded<typeof ProviderDefinition.SaveInput>, "connection" | "connectionPatch">,
    ) {
      const authored = yield* client.provider.definition.get({ location })
      const target = authored.data.targets.find(
        (target) => target.scope === "global" && target.preferred && target.writable,
      )
      if (!target) return yield* Effect.die(new Error("Provider get did not return a writable global target"))
      const saved = yield* client.provider.definition.save({
        location,
        ...Schema.decodeUnknownSync(ProviderDefinition.SaveInput)({
          providerID,
          submissionID,
          target: { scope: target.scope, path: target.path },
          expectedDigest: target.digest,
          patch,
          credential,
          ...scoped,
        }),
      })
      expect(saved.data.definition.status).toBe("saved")
      return saved.data
    })
    const run = Effect.fnUntraced(function* (
      sessionID: Session.ID,
      prompt: string,
      id?: SessionMessage.ID,
      files?: PromptInput.Prompt["files"],
    ) {
      yield* client.session.prompt({ sessionID, id, text: prompt, files, resume: false })
      yield* awaitWithTimeout(
        Context.get(context, Session.Service).resume(sessionID),
        "The fixture request did not complete",
        "10 seconds",
      )
      const messages = yield* client.session.context({ sessionID })
      return messages.findLast((message) => message.type === "assistant")
    })
    return { client, location, save, run, close: Scope.close(scope, Exit.void) }
  })
})

const definitionPatch = (baseURL: string) => ({
  set: {
    name: "P0 Connection Fixture",
    package: "@omnixa/ai/providers/openai-compatible",
    settings: { baseURL },
    models: {
      [modelID]: {
        modelID,
        name: "Shared Model",
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        limit: { context: 128_000, output: 16_000 },
      },
    },
  },
})

it.live(
  "creating the first credential inactive leaves no default in both public credential reads",
  () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped("omnixa-inactive-credential-")
      const host = yield* boot(tmp.path)
      const stored = yield* host.client.credential.create({
        integrationID: Integration.ID.make(providerID),
        activate: false,
        value: Credential.Key.make({ type: "key", key: "inactive-fixture" }),
      })
      const active = Effect.map(
        host.client.credential.list(),
        (rows) => rows.find((entry) => entry.id === stored.id)?.active,
      )
      expect([stored.active, yield* active]).toEqual([false, false])
      yield* host.client.credential.activate({ credentialID: stored.id })
      expect(yield* active).toBe(true)
    }),
  30_000,
)

it.live(
  "P2 preset Key receipts survive response retries and a cold server restart without changing the active account",
  () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped("omnixa-preset-key-receipt-")
      const host = yield* boot(tmp.path)
      const integrationID = Integration.ID.make("openai")
      const accountA = yield* host.client.integration.connect.key({
        location: host.location,
        integrationID,
        submissionID: "preset-a",
        key: "preset-fixture-a",
        label: "A",
      })
      const input = {
        location: host.location,
        integrationID,
        submissionID: "preset-b",
        key: "preset-fixture-b",
        label: "B",
      }
      const receipts = yield* Effect.all(
        [host.client.integration.connect.key(input), host.client.integration.connect.key(input)],
        { concurrency: "unbounded" },
      )
      expect(receipts[0].data).toEqual(receipts[1].data)
      expect(receipts[0].data).toMatchObject({ submissionID: "preset-b", stage: "complete" })
      const current = yield* host.client.integration.get({ location: host.location, integrationID })
      expect(current.data.connections).toHaveLength(2)
      expect(
        current.data.connections.find((item) => item.type === "credential" && item.active !== false),
      ).toMatchObject({ id: accountA.data.connection.id })
      const accountC = yield* host.client.integration.connect.key({
        location: host.location,
        integrationID,
        submissionID: "preset-c",
        key: "preset-fixture-c",
        label: "C",
        activate: true,
      })
      yield* host.close
      const reopened = yield* boot(tmp.path)
      const retry = yield* reopened.client.integration.connect.key({ ...input, location: reopened.location })
      expect(retry.data).toEqual(receipts[0].data)
      const restored = yield* reopened.client.integration.get({ location: reopened.location, integrationID })
      expect(restored.data.connections).toHaveLength(3)
      expect(
        restored.data.connections.find((item) => item.type === "credential" && item.active !== false),
      ).toMatchObject({ id: accountC.data.connection.id })
      expect(
        yield* reopened.client.integration.connect
          .key({ ...input, location: reopened.location, key: "preset-fixture-changed" })
          .pipe(Effect.flip),
      ).toMatchObject({ _tag: "InvalidRequestError" })
      yield* reopened.client.credential.remove({ credentialID: receipts[0].data.connection.id })
      expect(
        yield* reopened.client.integration.connect.key({ ...input, location: reopened.location }).pipe(Effect.flip),
      ).toMatchObject({ _tag: "InvalidRequestError" })
      expect(
        (yield* reopened.client.integration.get({ location: reopened.location, integrationID })).data.connections,
      ).toHaveLength(2)
      expect(JSON.stringify(receipts)).not.toContain("preset-fixture-")
    }),
  30_000,
)

it.live(
  "P2 probes apply the edited connection model patch independently of the credential preview selector",
  () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped("omnixa-scoped-probe-")
      const fixture = yield* generationServer
      const host = yield* boot(tmp.path)
      const initial = yield* host.save(
        providerID,
        "probe-a",
        definitionPatch(new URL("/gateway/v1", fixture.server.url).href),
        {
          type: "create",
          key: "p0-account-a",
          label: "A",
        },
      )
      const accountB = yield* host.client.integration.connect.key({
        location: host.location,
        integrationID: Integration.ID.make(providerID),
        submissionID: "probe-b",
        key: "p0-account-b",
        label: "B",
      })
      const connection = accountB.data.connection
      const definition = {
        type: "stored" as const,
        target: initial.info!.target!,
        expectedDigest: initial.info!.target!.digest,
        patch: {},
        connection,
        connectionPatch: {
          set: {
            models: {
              "b-only": {
                modelID: "wire-b",
                variantsMode: "replace",
                variants: [{ id: "deep", settings: { reasoningEffort: "high" } }],
              },
            },
          },
        },
      }
      const result = yield* host.client.provider.definition.probe({
        location: host.location,
        ...Schema.decodeUnknownSync(ProviderDiscovery.ProbeInput)({
          providerID,
          definition,
          credential: { type: "connection", connection },
          modelID: "b-only",
          variant: "deep",
        }),
      })
      expect(result.data.ok).toBe(true)
      expect(fixture.requests).toMatchObject([{ account: "B", model: "wire-b", effort: "high" }])
      const second = yield* host.client.provider.definition.probe({
        location: host.location,
        ...Schema.decodeUnknownSync(ProviderDiscovery.ProbeInput)({
          providerID,
          definition,
          credential: { type: "connection", connection: { type: "credential", id: initial.credential.credentialID } },
          modelID: "b-only",
          variant: "deep",
        }),
      })
      expect(second.data.ok).toBe(true)
      expect(fixture.requests[1]).toMatchObject({ account: "A", model: "wire-b", effort: "high" })
      expect(
        (yield* host.client.provider.definition.get({ location: host.location, providerID })).data.definitions[0]
          .definition.connections,
      ).toBeUndefined()
      expect(fixture.rejected).toEqual([])
      expect(fixture.listings).toEqual([])
    }),
  30_000,
)

it.live(
  "adding B keeps A active and a reopened server retains membership and connection metadata",
  () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped("omnixa-p0-connection-membership-")
      const fixture = yield* generationServer
      const host = yield* boot(tmp.path)
      const baseURL = new URL("/gateway/v1", fixture.server.url).href
      const first = yield* host.save(providerID, "p0-membership-a", definitionPatch(baseURL), {
        type: "create",
        key: "p0-account-a",
        label: "Account A",
      })
      expect(first.info?.definition.adoption?.phase).toBe("ready")
      const credentialA = first.credential.credentialID
      expect(credentialA).toBeDefined()
      if (!credentialA) return yield* Effect.die(new Error("The first save did not return its credential ID"))

      const second = yield* host.save(
        providerID,
        "p0-membership-b",
        { set: { name: "P0 Connection Fixture" } },
        { type: "create", key: "p0-account-b", label: "Account B", activate: false },
      )
      expect(second.credential.credentialID).toBeDefined()
      expect(second.credential.credentialID).not.toBe(credentialA)
      expect(second.info?.activeConnection).toMatchObject({ type: "credential", id: credentialA })
      const active = second.info?.connections.find(
        (connection) => connection.type === "credential" && connection.id === credentialA,
      )
      expect(active).toBeDefined()

      const connectionA = { type: "credential" as const, id: credentialA }
      const refreshedA = yield* host.client.provider.discovery.refresh({
        location: host.location,
        providerID,
        connection: connectionA,
      })
      expect(refreshedA.data.candidates.map((candidate) => candidate.id)).toEqual([modelID])
      expect(refreshedA.data.candidates[0]?.metadata.limit).toMatchObject({ context: 128_000, output: 16_000 })
      expect(refreshedA.data.managed.map((member) => [member.modelID, member.membership])).toEqual([
        [modelID, "present"],
      ])

      yield* host.close
      const reopened = yield* boot(tmp.path)
      const definition = yield* reopened.client.provider.definition.get({
        location: reopened.location,
        providerID,
      })
      const restored = definition.data.definitions.find((item) => item.providerID === providerID)
      expect(restored?.definition.models?.[modelID]?.name).toBe("Shared Model")
      expect(restored?.connections).toHaveLength(2)
      expect(restored?.activeConnection).toMatchObject({ type: "credential", id: credentialA })
      const restoredB = restored?.connections.find(
        (connection) =>
          connection.type === "credential" && connection.id !== credentialA && connection.label === "Account B",
      )
      expect(restoredB).toBeDefined()
      if (restoredB?.type !== "credential")
        return yield* Effect.die(new Error("Reopened Server omitted the saved B credential"))
      const refreshedB = yield* reopened.client.provider.discovery.refresh({
        location: reopened.location,
        providerID,
        connection: { type: "credential", id: restoredB.id },
      })
      expect(refreshedB.data.candidates.map((candidate) => candidate.id)).toEqual([modelID, Model.ID.make("b-only")])
      expect(refreshedB.data.candidates[0]?.metadata.limit).toMatchObject({ context: 1_000_000, output: 128_000 })
      expect(
        refreshedB.data.candidates.find((candidate) => candidate.id === Model.ID.make("b-only"))?.managedRefs,
      ).toEqual([])
      expect(refreshedB.data.managed.map((member) => [member.modelID, member.membership])).toEqual([
        [modelID, "present"],
      ])
      expect(fixture.rejected).toEqual([])
      expect(fixture.requests).toEqual([])
      expect(fixture.listings.map((listing) => listing.account).sort()).toEqual(["A", "B"])
      return undefined
    }),
  30_000,
)

it.live(
  "P1 ordinary sessions persist an explicit connection and send the same model through their own account",
  () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped("omnixa-p0-connection-session-")
      const fixture = yield* generationServer
      const host = yield* boot(tmp.path)
      const baseURL = new URL("/gateway/v1", fixture.server.url).href
      const saved = yield* host.save(providerID, "p0-account-a", definitionPatch(baseURL), {
        type: "create",
        key: "p0-account-a",
        label: "Account A",
      })
      expect(saved.info?.definition.adoption?.phase).toBe("ready")
      const credentialA = saved.credential.credentialID
      const second = yield* host.save(
        providerID,
        "p0-account-b",
        { set: { name: "P0 Connection Fixture" } },
        { type: "create", key: "p0-account-b", label: "Account B", activate: false },
      )
      expect(second.credential.credentialID).toBeDefined()
      expect(second.credential.credentialID).not.toBe(credentialA)
      if (!second.credential.credentialID)
        return yield* Effect.die(new Error("Explicit connection fixture did not save the B credential"))

      if (!credentialA) return yield* Effect.die(new Error("Missing A credential"))
      const connectionA = { type: "credential" as const, id: credentialA }
      const connectionB = { type: "credential" as const, id: second.credential.credentialID }
      const start = Effect.fnUntraced(function* (
        server: typeof host,
        connection: typeof connectionA,
        correlation: string,
        existing?: Session.ID,
        files?: PromptInput.Prompt["files"],
      ) {
        const model = { providerID, id: modelID, connection }
        const session = existing
          ? yield* server.client.session.get({ sessionID: existing })
          : yield* server.client.session.create({
              location: server.location,
              agent: Agent.ID.make("build"),
              title: correlation,
              model,
            })
        expect(session.model).toMatchObject(model)
        const inputID = SessionMessage.ID.create()
        const gate = { arrived: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() }
        fixture.gates.set(correlation, gate)
        const fiber = yield* server.run(Session.ID.make(session.id), correlation, inputID, files).pipe(Effect.forkChild)
        yield* awaitWithTimeout(
          Effect.promise(() => gate.arrived.promise),
          "The correlated request never arrived",
          "8 seconds",
        )
        return { server, session, inputID, correlation, gate, fiber, connection }
      })
      const first = yield* start(host, connectionA, "fixture-request-17")
      const secondRun = yield* start(host, connectionB, "fixture-request-42")
      expect(fixture.requests.map((request) => request.correlation)).toEqual([first.correlation, secondRun.correlation])
      // Complete and read back the second Session before allowing the first request to return.
      const finish = Effect.fnUntraced(function* (run: typeof first, account: "A" | "B") {
        run.gate.release.resolve()
        const assistant = yield* Fiber.join(run.fiber)
        expect(assistant).toMatchObject({
          type: "assistant",
          finish: "stop",
          content: [{ type: "text", text: "answer-" + account }],
        })
        expect(assistant?.attempts).toHaveLength(1)
        const attempt = assistant?.attempts?.[0]
        expect(attempt).toMatchObject({
          connection: run.connection,
          connectionAlias: "Account " + account,
          resultAnchorInputID: run.inputID,
          apiModelID: modelID,
          transition: "initial",
          selection: { providerID, id: modelID, connection: run.connection },
        })
        expect(attempt?.sourceRevision).toBeString()
        const history = yield* run.server.client.session.context({ sessionID: run.session.id })
        expect(history.find((message) => message.id === run.inputID)).toMatchObject({
          type: "user",
          text: run.correlation,
          selection: { model: { connection: run.connection }, sourceRevision: attempt?.sourceRevision },
        })
        return attempt?.attemptID
      })
      const secondAttempt = yield* finish(secondRun, "B")
      const firstAttempt = yield* finish(first, "A")
      expect(firstAttempt).toBeString()
      expect(secondAttempt).toBeString()
      expect(firstAttempt).not.toBe(secondAttempt)
      const verifyAccount = (correlation: string, expected: "A" | "B") => {
        const matching = fixture.requests.filter((request) => request.correlation === correlation)
        expect(matching).toHaveLength(1)
        expect(matching[0]).toMatchObject({ path: "/gateway/v1/chat/completions", model: modelID, account: expected })
      }
      verifyAccount(first.correlation, "A")
      verifyAccount(secondRun.correlation, "B")
      expect(() => verifyAccount(secondRun.correlation, "A")).toThrow()
      expect(fixture.rejected).toEqual([])
      expect(fixture.requests).toHaveLength(2)
      const after = yield* host.client.provider.definition.get({ location: host.location, providerID })
      expect(after.data.definitions.find((item) => item.providerID === providerID)?.activeConnection).toMatchObject({
        ...connectionA,
        active: true,
        label: "Account A",
      })

      // The same Sessions must retain their accounts across a different default, catalog and process.
      yield* host.save(
        providerID,
        "b-more-models",
        {},
        { type: "keep" },
        {
          connection: connectionB,
          connectionPatch: {
            set: {
              modelsMode: "explicit",
              models: {
                shared: { limit: { context: 1_000_000, output: 128_000 }, capabilities: { input: ["text", "image"] } },
                "b-only": {},
              },
            },
          },
        },
      )
      yield* host.client.credential.activate({ credentialID: connectionB.id })
      yield* host.close
      const reopened = yield* boot(tmp.path)
      const current = yield* reopened.client.provider.definition.get({ location: reopened.location, providerID })
      expect(current.data.definitions[0].activeConnection).toMatchObject({ ...connectionB, active: true })
      const catalog = Effect.fnUntraced(function* (connection: typeof connectionA) {
        const result = yield* reopened.client.model.list({
          location: reopened.location,
          scope: { providerID, connection },
        })
        return result.data.map((model) => [model.id, model.limit.context])
      })
      expect(yield* catalog(connectionA)).toEqual([[modelID, 128_000]])
      const b = yield* catalog(connectionB)
      expect(b).toHaveLength(2)
      expect(b).toContainEqual([modelID, 1_000_000])
      expect(b.map(([id]) => id)).toContain(Model.ID.make("b-only"))
      const image = [
        {
          name: "pixel.png",
          uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        },
      ]
      const denied = yield* reopened.client.session
        .prompt({
          sessionID: first.session.id,
          text: "fixture-request-81",
          files: image,
          resume: false,
        })
        .pipe(Effect.match({ onFailure: (error) => error, onSuccess: () => undefined }))
      expect(denied).toMatchObject({ _tag: "InvalidRequestError", field: "files" })
      expect(yield* reopened.client.session.inbox.list({ sessionID: first.session.id })).toEqual([])
      expect(fixture.requests).toHaveLength(2)
      const againB = yield* start(reopened, connectionB, "fixture-request-84", secondRun.session.id, image)
      const againA = yield* start(reopened, connectionA, "fixture-request-91", first.session.id)
      yield* finish(againA, "A")
      yield* finish(againB, "B")
      verifyAccount(againB.correlation, "B")
      expect(fixture.requests.find((request) => request.correlation === againB.correlation)?.image).toBe(true)
      verifyAccount(againA.correlation, "A")

      yield* reopened.client.credential.update({ credentialID: credentialA, label: "Personal" })
      yield* reopened.save(
        providerID,
        "pause-a",
        {},
        { type: "keep" },
        {
          connection: connectionA,
          connectionPatch: { set: { disabled: true } },
        },
      )
      const sessionID = first.session.id
      const blocked = yield* reopened.client.session
        .prompt({ sessionID, text: "fixture-request-93", resume: false })
        .pipe(Effect.flip)
      expect(blocked).toMatchObject({ _tag: "InvalidRequestError", kind: "model_source_unavailable", field: "model" })
      expect(yield* reopened.client.session.inbox.list({ sessionID })).toEqual([])
      expect(fixture.requests).toHaveLength(4)
      yield* reopened.client.credential.remove({ credentialID: credentialA })
      const history = yield* reopened.client.session.context({ sessionID })
      const aliases = history.flatMap((message) =>
        message.type === "assistant" ? (message.attempts?.map((attempt) => attempt.connectionAlias) ?? []) : [],
      )
      expect(aliases).toEqual(["Account A", "Account A"])
      const stillB = yield* start(reopened, connectionB, "fixture-request-96", secondRun.session.id)
      yield* finish(stillB, "B")
      verifyAccount(stillB.correlation, "B")
      expect(fixture.requests).toHaveLength(5)
      expect(fixture.rejected).toEqual([])
      return undefined
    }),
  30_000,
)
