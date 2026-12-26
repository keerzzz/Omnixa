import { describe, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { pathToFileURL } from "node:url"
import path from "node:path"
import { LLMClient, RequestExecutor } from "@omnixa/ai/route"
import { fromPromise } from "@omnixa/plugin/promise/adapter"
import { inspectArchive } from "@omnixa/plugin/package-archive"
import { buildDirectoryArchive } from "@omnixa/plugin/package-source"
import { ensurePluginRuntime } from "@omnixa/plugin/runtime"
import { LayerNodePlatform } from "@omnixa/core/effect/app-node-platform"
import { Agent } from "@omnixa/core/agent"
import { Bus } from "@omnixa/core/bus"
import { Config } from "@omnixa/core/config"
import { Integration } from "@omnixa/core/integration"
import { Location } from "@omnixa/core/location"
import { KV } from "@omnixa/core/kv"
import { Model } from "@omnixa/core/model"
import { ModelGroup } from "@omnixa/core/model-group"
import { Plugin } from "@omnixa/core/plugin"
import { LocalPackageRuntime } from "@omnixa/core/plugin/local-package"
import { storage } from "@omnixa/core/plugin/host"
import { Provider } from "@omnixa/core/provider"
import { Rpc } from "@omnixa/core/rpc"
import { Session } from "@omnixa/core/session"
import { SessionRunner } from "@omnixa/core/session/runner/index"
import { SessionRunnerLLM } from "@omnixa/core/session/runner/llm"
import { SessionStore } from "@omnixa/core/session/store"
import { SessionEvent } from "@omnixa/schema/session-event"
import { Document, Info } from "@omnixa/schema/config"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Effect, Fiber, Layer, Schema, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { awaitWithTimeout, testEffect } from "../lib/effect"
import { makePluginTestLayerWith } from "./fixture"

ensurePluginRuntime()

type PromisePluginInput = Parameters<typeof fromPromise>[0]

function isPromisePlugin(value: unknown): value is PromisePluginInput {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "setup" in value &&
    typeof value.setup === "function"
  )
}

/**
 * Builds a self-contained in-repo managed multi-account plugin archive using ONLY the public
 * `@omnixa/plugin` SDK. No external workspace paths or pre-injected `ctx.options.routes` are used.
 */
async function packSyntheticManagedArchive(options: {
  readonly id?: string
  readonly version: string
  readonly serverCode: string
  readonly rendererCode?: string
}) {
  const id = options.id ?? "synth.pool"
  const manifest = {
    schema: "omnixa.local-package/1",
    id,
    name: "Synthetic Managed Pool",
    version: options.version,
    hostVersion: "0.0.28",
    renderer: "renderer.cjs",
    imports: { renderer: ["@omnixa/gui-extensions/sdk"] },
    management: { page: `${id}.page`, rpc: `${id}.rpc` },
    capabilities: [
      "window.settings",
      "window.style",
      "server.provider",
      "server.integration",
      "server.rpc",
      "server.storage",
      "server.hook",
      "server.network.loopback",
    ],
    assets: [],
    server: {
      id: `${id}.server`,
      entry: "server.js",
      imports: ["@omnixa/plugin", "effect", "node:http", "node:crypto"],
    },
  }
  const scratch = await mkdtemp(path.join(tmpdir(), "omnixa-synth-pkg-"))
  try {
    await writeFile(path.join(scratch, "manifest.json"), JSON.stringify(manifest))
    await writeFile(path.join(scratch, "server.js"), options.serverCode)
    await writeFile(
      path.join(scratch, "renderer.cjs"),
      options.rendererCode ?? `exports.default = function () { return undefined }\n`,
    )
    const built = await buildDirectoryArchive(scratch, { hostVersion: "0.0.28" })
    const bytes = built.bytes
    const digest = createHash("sha256").update(bytes).digest("hex")
    const inspected = await inspectArchive(bytes, "documents", undefined, digest)
    if (inspected.manifest.schema !== "omnixa.local-package/1" || !inspected.manifest.server) {
      throw new Error("Expected valid synthetic managed server package")
    }
    const entryPath = await LocalPackageRuntime.materializeServerPackage(
      inspected.manifest.id,
      digest,
      inspected.manifest,
      inspected.files,
    )
    return { bytes, digest, manifest: inspected.manifest, files: inspected.files, entryPath }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

async function importPluginDefinition(entryPath: string): Promise<PromisePluginInput> {
  const mod: unknown = await import(`${pathToFileURL(entryPath).href}?v=${crypto.randomUUID()}`)
  const exported = typeof mod === "object" && mod !== null && "default" in mod ? mod.default : mod
  if (!isPromisePlugin(exported)) throw new Error(`Invalid plugin export at ${entryPath}`)
  return exported
}

const healthySyntheticServerCode = `
import { createServer } from "node:http"
import { randomUUID } from "node:crypto"
import { Schema } from "effect"
import { Model, Plugin, Provider, Rpc } from "@omnixa/plugin"

const rpcDef = Rpc.define({
  id: "synth.pool.rpc",
  methods: {
    status: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.Struct({
        running: Schema.Boolean,
        modelCount: Schema.Int,
        catalogModelCount: Schema.Int,
        connectedAccountCount: Schema.Int,
        accounts: Schema.Array(Schema.Struct({
          id: Schema.String,
          label: Schema.String,
          enabled: Schema.Boolean,
          status: Schema.String,
          connectionId: Schema.optional(Schema.String),
        })),
      })),
    },
    addAccount: {
      input: Schema.toStandardSchemaV1(Schema.Struct({
        label: Schema.String,
        expired: Schema.optional(Schema.Boolean),
      })),
      output: Schema.toStandardSchemaV1(Schema.Struct({
        id: Schema.String,
        label: Schema.String,
        connectionId: Schema.String,
      })),
    },
    setServiceEnabled: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ enabled: Schema.Boolean })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ running: Schema.Boolean, url: Schema.optional(Schema.String) })),
    },
    setNextMode: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ mode: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ ok: Schema.Boolean })),
    },
    requests: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.Array(Schema.Struct({
        accountId: Schema.String,
        model: Schema.String,
        attempt: Schema.Int,
      }))),
    },
  },
  events: {},
})

export default Plugin.define({
  id: "synth.pool.server",
  async setup(ctx) {
    const integrationID = "synth-pool"
    const providerID = Provider.ID.make(integrationID)
    const methodID = "pool-account"
    const storageKey = "accounts:" + ctx.location.directory
    const saved = (await ctx.storage.get(storageKey)) ?? []
    const accounts = Array.isArray(saved) ? saved.map((a) => ({ ...a })) : []
    const connToAccount = new Map()
    const accountToConn = new Map()
    const usageByAccount = new Map()
    const seenRequests = []
    let serviceEnabled = false
    let nextMode = "ok"
    let transientFailuresLeft = 0
    let mockServer = undefined
    let mockOrigin = undefined
    let mockKey = undefined
    let routingRegs = []
    let markMockClosing = () => {}

    const intReg = await ctx.integration.transform((editor) => {
      editor.update(integrationID, (item) => { item.name = "Synthetic Pool" })
      editor.method.update({
        integrationID,
        method: {
          type: "key",
          label: "Synthetic Pool Account",
          form: [
            { type: "string", key: "accountId", title: "Account ID", required: true, hidden: true },
            { type: "string", key: "location", title: "Location", required: true, hidden: true },
          ],
        },
      })
    })

    const syncConnections = async (extraIds = []) => {
      connToAccount.clear()
      accountToConn.clear()
      const info = await ctx.integration.get({ integrationID }).catch(() => undefined)
      const connections = info?.data?.connections ?? info?.connections
      if (!Array.isArray(connections)) return
      const known = new Set([...accounts.map((a) => a.id), ...extraIds])
      for (const conn of connections) {
        if (conn.type !== "credential") continue
        const cred = await ctx.integration.connection.resolve(conn).catch(() => undefined)
        if (!cred) continue
        const meta = cred.type === "key" ? (cred.configuration ?? {}) : (cred.metadata ?? {})
        if (meta.location !== ctx.location.directory || typeof meta.accountId !== "string" || !known.has(meta.accountId)) continue
        connToAccount.set(conn.id, meta.accountId)
        accountToConn.set(meta.accountId, conn.id)
      }
    }
    await syncConnections()

    const usableBoundAccounts = () => accounts.filter((a) => a.enabled && a.status === "active" && accountToConn.has(a.id))
    const quotaOf = (accountId) => {
      const idx = accounts.findIndex((a) => a.id === accountId)
      const total = Math.max(10, 100 - (idx >= 0 ? idx * 10 : 0))
      const used = usageByAccount.get(accountId) ?? 0
      return { total, remaining: Math.max(0, total - used) }
    }

    const stopMock = async () => {
      const closing = mockServer
      mockServer = undefined
      mockOrigin = undefined
      mockKey = undefined
      if (closing) {
        // Stop accepting new connections immediately while letting any already-accepted stream finish cleanly.
        closing.closeIdleConnections?.()
        const closed = new Promise((resolve) => closing.close(() => resolve()))
        markMockClosing()
        await closed
      }
    }

    const startMock = async () => {
      if (mockServer) return
      const key = randomUUID()
      const stopping = Promise.withResolvers()
      const finishSlow = Promise.withResolvers()
      markMockClosing = () => stopping.resolve()
      const srv = createServer(async (req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1")
        // Fixture control connection is accepted before shutdown. Cancelling it releases the old stream.
        if (url.pathname === "/_fixture/withdrawal") {
          res.writeHead(200, { "content-type": "text/plain" })
          res.flushHeaders()
          res.on("close", () => finishSlow.resolve())
          await stopping.promise
          res.write("withdrawn")
          await finishSlow.promise
          res.end()
          return
        }
        const m = /^\\/accounts\\/([^/]+)\\/v1\\/chat\\/completions$/.exec(url.pathname)
        if (req.method !== "POST" || !m) {
          res.writeHead(404).end()
          return
        }
        if (req.headers.authorization !== "Bearer " + key) {
          res.writeHead(401).end()
          return
        }
        const accountId = decodeURIComponent(m[1])
        const chunks = []
        for await (const c of req) chunks.push(c)
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")
        const model = parsed.model ?? "synth-model"
        seenRequests.push({ accountId, model, attempt: seenRequests.length + 1 })
        if (nextMode === "retry503" && transientFailuresLeft > 0) {
          transientFailuresLeft -= 1
          res.writeHead(503, { "content-type": "application/json", "retry-after": "0" }).end(JSON.stringify({ error: { message: "transient 503" } }))
          return
        }
        if (nextMode === "perm403") {
          res.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "forbidden 403" } }))
          return
        }
        if (nextMode === "slow-stream") {
          res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" })
          res.write("data: " + JSON.stringify({ id: "slow", object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta: { role: "assistant", content: "in-flight-" }, finish_reason: null }] }) + "\\n\\n")
          await finishSlow.promise
          res.write("data: " + JSON.stringify({ id: "slow", object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta: { content: "finished:" + accountId }, finish_reason: "stop" }], usage: { prompt_tokens: 4, completion_tokens: 4, total_tokens: 8 } }) + "\\n\\n")
          res.end("data: [DONE]\\n\\n")
          return
        }
        usageByAccount.set(accountId, (usageByAccount.get(accountId) ?? 0) + 1)
        const reply = "Native reply from " + accountId + " (" + model + ")"
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" })
        res.write("data: " + JSON.stringify({ id: "c-" + seenRequests.length, object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta: { role: "assistant", content: reply }, finish_reason: null }] }) + "\\n\\n")
        res.write("data: " + JSON.stringify({ id: "c-" + seenRequests.length, object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 6, completion_tokens: 5, total_tokens: 11 } }) + "\\n\\n")
        res.end("data: [DONE]\\n\\n")
      })
      await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve))
      const addr = srv.address()
      mockServer = srv
      mockOrigin = "http://127.0.0.1:" + addr.port
      mockKey = key
    }

    const disposeRouting = async () => {
      for (const reg of routingRegs.toReversed()) await reg.dispose()
      routingRegs = []
    }

    const syncRouting = async () => {
      await disposeRouting()
      if (!serviceEnabled) {
        await stopMock()
        return
      }
      await syncConnections()
      await startMock()
      routingRegs.push(
        await ctx.provider.transform((editor) => {
          if (!serviceEnabled || !mockOrigin) return
          const conn = editor.connection(integrationID)
          if (!conn || conn.type !== "credential") return
          const accountId = connToAccount.get(conn.id)
          const matched = accounts.find((a) => a.id === accountId && a.enabled && a.status === "active")
          if (!matched) return
          const baseURL = mockOrigin + "/accounts/" + encodeURIComponent(matched.id) + "/v1"
          editor.add({
            info: {
              ...Provider.Info.empty(providerID),
              integrationID,
              activation: "enabled",
              name: "Synthetic Pool",
              package: "@omnixa/ai/providers/openai-compatible",
              settings: { baseURL, apiKey: "plugin-managed" },
            },
            models: [{
              ...Model.Info.default(providerID, Model.ID.make("synth-model")),
              package: "@omnixa/ai/providers/openai-compatible",
              settings: { baseURL, apiKey: "plugin-managed" },
              limit: { context: 32000, output: 4096 },
            }],
            sourceConnection: conn,
          })
        }),
      )
      routingRegs.push(
        await ctx.session.hook("model.quota", async (evt) => {
          if (!serviceEnabled || !evt.connection || evt.connection.type !== "credential") return
          const accountId = connToAccount.get(evt.connection.id)
          if (!accountId) return
          const q = quotaOf(accountId)
          evt.quota = {
            status: "known",
            source: integrationID,
            connection: evt.connection,
            windows: [{ id: accountId, unit: "request", scope: "account", remaining: q.remaining, total: q.total }],
          }
        }, { providerID }),
      )
      routingRegs.push(
        await ctx.session.hook("http.request", async (evt) => {
          if (!mockKey || !evt.connection || evt.connection.type !== "credential") return
          const headers = new Headers(evt.request.headers)
          headers.set("authorization", "Bearer " + mockKey)
          const body = await evt.request.clone().text()
          evt.request = new Request(evt.request.url, { method: evt.request.method, headers, body })
        }, { providerID }),
      )
    }

    const rpcReg = await ctx.rpc.register(rpcDef, {
      status: async () => ({
        running: serviceEnabled,
        modelCount: serviceEnabled && usableBoundAccounts().length > 0 ? 1 : 0,
        catalogModelCount: 1,
        connectedAccountCount: usableBoundAccounts().length,
        accounts: accounts.map((a) => ({
          ...a,
          ...(accountToConn.has(a.id) ? { connectionId: accountToConn.get(a.id) } : {}),
        })),
      }),
      addAccount: async (input) => {
        const id = "acct-" + (accounts.length + 1)
        const record = { id, label: input.label, enabled: true, status: input.expired ? "expired" : "active" }
        accounts.push(record)
        await ctx.storage.set(storageKey, accounts)
        await ctx.integration.connect.key({
          integrationID,
          submissionID: crypto.randomUUID(),
          key: "plugin-managed",
          answer: { accountId: id, location: ctx.location.directory },
          label: input.label,
        })
        await syncConnections([id])
        if (serviceEnabled) await syncRouting()
        return { id, label: input.label, connectionId: accountToConn.get(id) }
      },
      setServiceEnabled: async (input) => {
        serviceEnabled = input.enabled
        await syncRouting()
        return { running: serviceEnabled, ...(mockOrigin ? { url: mockOrigin } : {}) }
      },
      setNextMode: async (input) => {
        nextMode = input.mode
        transientFailuresLeft = input.mode === "retry503" ? 1 : 0
        return { ok: true }
      },
      requests: async () => [...seenRequests],
    })

    return async () => {
      serviceEnabled = false
      await disposeRouting()
      await rpcReg.dispose()
      await intReg.dispose()
      await stopMock()
    }
  },
})
`

describe("In-repo managed native plugin lifecycle: normal empty-options R5/R6, R3 single-faults, M5 in-flight & M6 isolation", () => {
  const counters = { llmStreamCalls: 0, auxCalls: 0 }

  const countingLLMClientLayer = Layer.effect(
    LLMClient.Service,
    Effect.gen(function* () {
      const inner = yield* LLMClient.Service
      return LLMClient.Service.of({
        stream: (request, options) => {
          counters.llmStreamCalls += 1
          return inner.stream(request, options)
        },
        generate: (request, options) => {
          counters.auxCalls += 1
          return inner.generate(request, options)
        },
        compact: inner.compact,
      })
    }),
  ).pipe(Layer.provide(LLMClient.layer), Layer.provide(RequestExecutor.layer), Layer.provide(FetchHttpClient.layer))

  const TestRuntime = makePluginTestLayerWith(
    LayerNode.group([SessionRunnerLLM.node, ModelGroup.node, SessionStore.node]),
    undefined,
    [LayerNodePlatform.llmClient.replace(countingLLMClientLayer), Bus.node.replace(Bus.configured({ persist: true }))],
  )

  const it = testEffect(TestRuntime)

  it.live(
    "normal empty-options load: R5 offline across 4 states/5 categories, same-label native connections, R6 normal + automatic 503 retry + 403 + M5 in-flight withdrawal",
    () =>
      Effect.gen(function* () {
        const pluginSvc = yield* Plugin.Service
        const agentSvc = yield* Agent.Service
        const bus = yield* Bus.Service
        const integration = yield* Integration.Service
        const location = yield* Location.Service
        const providerSvc = yield* Provider.Service
        const configTest = yield* Config.Test
        const rpcSvc = yield* Rpc.Service
        const sessionSvc = yield* Session.Service
        const runner = yield* SessionRunner.Service

        // R5 outbound observer: counts ALL 5 external categories including rejected/unreached attempts!
        const externalAttempts = { login: 0, renewal: 0, catalog: 0, balance: 0, inference: 0 }
        const localLoopbackAttempts = { inference: 0, auxOnMainTarget: 0, accepted: 0 }
        const originalFetch = globalThis.fetch
        globalThis.fetch = Object.assign(
          async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
            const url = new URL(input instanceof Request ? input.url : input.toString())
            const isLoopback = url.hostname === "127.0.0.1" || url.hostname === "localhost"
            if (!isLoopback) {
              if (url.pathname.includes("/refresh")) externalAttempts.renewal += 1
              else if (url.pathname.includes("/auth") || url.pathname.includes("/login")) externalAttempts.login += 1
              else if (url.pathname.endsWith("/models")) externalAttempts.catalog += 1
              else if (url.pathname.includes("/balance") || url.pathname.includes("/billing"))
                externalAttempts.balance += 1
              else if (url.pathname.endsWith("/chat/completions")) externalAttempts.inference += 1
              throw new Error(`Blocked external attempt: ${url.href}`)
            }
            if (url.pathname.endsWith("/chat/completions")) {
              if (url.pathname.startsWith("/accounts/")) {
                localLoopbackAttempts.inference += 1
              } else {
                localLoopbackAttempts.auxOnMainTarget += 1
              }
              const response = await originalFetch(input, init)
              if (response.ok && url.pathname.startsWith("/accounts/")) localLoopbackAttempts.accepted += 1
              return response
            }
            return originalFetch(input, init)
          },
          { preconnect: originalFetch.preconnect },
        )

        try {
          // Positive calibration probe for all 5 external categories before zeroing.
          yield* Effect.promise(async () => {
            for (const probe of [
              "https://probe.invalid/auth/start",
              "https://probe.invalid/oauth/refresh",
              "https://probe.invalid/v1/models",
              "https://probe.invalid/v1/billing/balance",
              "https://probe.invalid/v1/chat/completions",
            ]) {
              let failed = false
              try {
                await globalThis.fetch(probe)
              } catch {
                failed = true
              }
              expect(failed).toBe(true)
            }
          })
          expect(externalAttempts).toEqual({ login: 1, renewal: 1, catalog: 1, balance: 1, inference: 1 })
          externalAttempts.login = 0
          externalAttempts.renewal = 0
          externalAttempts.catalog = 0
          externalAttempts.balance = 0
          externalAttempts.inference = 0

          const pkgA = yield* Effect.promise(() =>
            packSyntheticManagedArchive({ version: "1.0.0", serverCode: healthySyntheticServerCode }),
          )
          const defA = yield* Effect.promise(() => importPluginDefinition(pkgA.entryPath))
          const effectPluginA = fromPromise(defA)

          // Normal managed load with EMPTY options = {} (no pre-injected routes/mockBaseURL/mockPort!).
          const makeGen = (
            def: typeof effectPluginA,
            digest: string,
            version: string,
            rev: string,
          ): Plugin.Generation => ({
            ...def,
            revision: rev,
            managedPackage: {
              id: pkgA.manifest.id,
              digest,
              version,
              current: () => true,
            },
          })

          const StatusSchema = Schema.Struct({
            running: Schema.Boolean,
            modelCount: Schema.Number,
            catalogModelCount: Schema.Number,
            connectedAccountCount: Schema.Number,
            accounts: Schema.Array(Schema.Struct({ label: Schema.String })),
          })
          const AccountSchema = Schema.Struct({
            id: Schema.String,
            label: Schema.String,
            connectionId: Schema.String,
          })
          const callRpc = (method: string, input: Record<string, unknown> = {}) =>
            rpcSvc.call("synth.pool.rpc", method, input)

          // State 1 (R5 empty): activate offline -> 0 models, 0 external attempts.
          yield* pluginSvc.activate([makeGen(effectPluginA, pkgA.digest, "1.0.0", "rev-1")])
          const listed = yield* pluginSvc.list()
          expect(listed.find((p) => p.id === defA.id)?.state).toEqual({ status: "active" })
          const emptyStatus = Schema.decodeUnknownSync(StatusSchema)(yield* callRpc("status"))
          expect(emptyStatus).toMatchObject({
            running: false,
            modelCount: 0,
            catalogModelCount: 1,
            connectedAccountCount: 0,
          })
          expect(yield* providerSvc.get(Provider.ID.make("synth-pool"))).toBeUndefined()

          // Enabling service with 0 accounts must STILL expose 0 schedulable models.
          yield* callRpc("setServiceEnabled", { enabled: true })
          const emptyOnStatus = Schema.decodeUnknownSync(StatusSchema)(yield* callRpc("status"))
          expect(emptyOnStatus).toMatchObject({ running: true, modelCount: 0, connectedAccountCount: 0 })
          expect(yield* providerSvc.get(Provider.ID.make("synth-pool"))).toBeUndefined()
          yield* callRpc("setServiceEnabled", { enabled: false })

          // Add TWO accounts with the EXACT SAME label + one expired account (State 2 selected & State 3 expired).
          const acc1 = Schema.decodeUnknownSync(AccountSchema)(
            yield* callRpc("addAccount", {
              label: "Team Shared Label",
            }),
          )
          const acc2 = Schema.decodeUnknownSync(AccountSchema)(
            yield* callRpc("addAccount", {
              label: "Team Shared Label",
            }),
          )
          const accExpired = Schema.decodeUnknownSync(AccountSchema)(
            yield* callRpc("addAccount", {
              label: "Expired Account",
              expired: true,
            }),
          )
          expect(acc1.connectionId).not.toBe(acc2.connectionId)
          expect(accExpired.connectionId).toBeTruthy()

          // Still offline before explicit service enable -> 0 external calls, 0 loopback inference calls, 0 models.
          expect(externalAttempts).toEqual({ login: 0, renewal: 0, catalog: 0, balance: 0, inference: 0 })
          expect(localLoopbackAttempts.inference).toBe(0)

          // State 4 (R5 reinstall/reactivate retaining accounts): deactivate and reactivate -> stays strictly offline!
          yield* pluginSvc.activate([])
          yield* pluginSvc.activate([makeGen(effectPluginA, pkgA.digest, "1.0.0", "rev-2")])
          const retainedStatus = Schema.decodeUnknownSync(StatusSchema)(yield* callRpc("status"))
          expect(retainedStatus.running).toBe(false)
          expect(retainedStatus.modelCount).toBe(0)
          expect(retainedStatus.connectedAccountCount).toBe(2)
          expect(retainedStatus.accounts).toHaveLength(3)
          expect(externalAttempts).toEqual({ login: 0, renewal: 0, catalog: 0, balance: 0, inference: 0 })

          // Verify native Integration holds all 3 external connections.
          const intInfo = yield* integration.get(Integration.ID.make("synth-pool"))
          expect(intInfo?.connections.length).toBe(3)

          // Explicitly enable simulated model service -> native provider models appear per connection!
          yield* callRpc("setServiceEnabled", { enabled: true })
          yield* providerSvc.reload()
          const onStatus = Schema.decodeUnknownSync(StatusSchema)(yield* callRpc("status"))
          expect(onStatus).toMatchObject({ running: true, modelCount: 1, connectedAccountCount: 2 })

          yield* agentSvc.transform((editor) => {
            editor.update(Agent.ID.make("build"), (agent) => {
              agent.name = Agent.Name.make("Build")
              agent.mode = "primary"
              agent.originKind = "builtin"
            })
          })
          const group1 = Model.GroupID.make("pool-conn-1")
          const group2 = Model.GroupID.make("pool-conn-2")
          yield* configTest.setEntries([
            new Document({
              type: "document",
              info: Schema.decodeUnknownSync(Info)({
                modelGroups: {
                  [group1]: {
                    name: "Pool Conn 1",
                    enabled: true,
                    strategy: "order",
                    affinity: "session",
                    members: [
                      {
                        providerID: "synth-pool",
                        id: "synth-model",
                        connections: [{ ref: { type: "credential", id: acc1.connectionId } }],
                      },
                    ],
                  },
                  [group2]: {
                    name: "Pool Conn 2",
                    enabled: true,
                    strategy: "order",
                    affinity: "session",
                    members: [
                      {
                        providerID: "synth-pool",
                        id: "synth-model",
                        connections: [{ ref: { type: "credential", id: acc2.connectionId } }],
                      },
                    ],
                  },
                },
              }),
            }),
          ])

          const runOneStep = (groupID: Model.GroupID, text: string) =>
            Effect.gen(function* () {
              const session = yield* sessionSvc.create({ title: text, location: { directory: location.directory } })
              yield* sessionSvc.switchModel({
                sessionID: session.id,
                model: Model.GroupRef.make({ type: "group", groupID }),
              })
              const llmBefore = counters.llmStreamCalls
              const auxBefore = counters.auxCalls
              const httpBefore = localLoopbackAttempts.inference
              const auxHttpBefore = localLoopbackAttempts.auxOnMainTarget
              yield* sessionSvc.prompt({ sessionID: session.id, text, resume: false })
              const drainExit = yield* Effect.exit(runner.drain({ sessionID: session.id, force: false }))
              const events = yield* bus.log({ aggregateID: session.id }).pipe(Stream.runCollect)
              const types = events.map((event) => event.type)
              const history = yield* sessionSvc.messages({ sessionID: session.id })
              const assistant = history.filter(
                (m): m is Extract<typeof m, { type: "assistant" }> => m.type === "assistant",
              )
              const physicalAttempts = assistant.reduce((sum, m) => sum + (m.attempts?.length ?? 0), 0)
              const assistantText = assistant
                .flatMap((m) => m.content)
                .filter((p): p is Extract<typeof p, { type: "text" }> => p.type === "text")
                .map((p) => p.text)
                .join("")
              return {
                sessionID: session.id,
                drainTag: drainExit._tag,
                enqueued: types.filter((t) => t === "session.inbox.enqueued").length,
                delivered: types.filter((t) => t === "session.inbox.delivered").length,
                // An exhausted group may settle before Step.Started. Attempts still belong to one logical Step.
                steps: new Set(
                  events.flatMap((event) => {
                    if (Bus.isSynced(event) || event.type !== "session.attempt.started") return []
                    return [Schema.decodeUnknownSync(SessionEvent.Attempt.Started)(event).data.assistantMessageID]
                  }),
                ).size,
                startedSteps: types.filter((t) => t === "session.step.started").length,
                endedSteps: types.filter((t) => t === "session.step.ended").length,
                failedSteps: types.filter((t) => t === "session.step.failed").length,
                retries: types.filter((t) => t === "session.retry.scheduled").length,
                attemptStarts: types.filter((t) => t === "session.attempt.started").length,
                attemptEnds: types.filter((t) => t === "session.attempt.ended").length,
                attemptTerminals: assistant.flatMap(
                  (message) => message.attempts?.map((attempt) => attempt.terminal) ?? [],
                ),
                inputIDs: events.flatMap((event) => {
                  if (Bus.isSynced(event)) return []
                  if (event.type === SessionEvent.InboxEnqueued.type)
                    return [Schema.decodeUnknownSync(SessionEvent.InboxEnqueued)(event).data.inboxID]
                  if (event.type === SessionEvent.InboxDelivered.type)
                    return [Schema.decodeUnknownSync(SessionEvent.InboxDelivered)(event).data.inboxID]
                  return []
                }),
                physicalAttempts,
                llmStreams: counters.llmStreamCalls - llmBefore,
                auxCalls: counters.auxCalls - auxBefore,
                httpRequests: localLoopbackAttempts.inference - httpBefore,
                auxHttpRequests: localLoopbackAttempts.auxOnMainTarget - auxHttpBefore,
                assistantMessages: assistant.length,
                assistantReplies: assistant.filter((message) => message.finish === "stop").length,
                assistantText,
              }
            })

          // R6 Case 1: Normal 1-step reply routed to Account 1 via ModelGroup 1 -> 1/1/1/1/1/1/0/1!
          const normal1 = yield* runOneStep(group1, "Hello conn 1")
          expect(normal1).toMatchObject({
            drainTag: "Success",
            startedSteps: 1,
            endedSteps: 1,
            failedSteps: 0,
            retries: 0,
            attemptStarts: 1,
            attemptEnds: 1,
            enqueued: 1,
            delivered: 1,
            steps: 1,
            physicalAttempts: 1,
            llmStreams: 1,
            httpRequests: 1,
            auxHttpRequests: 0,
            auxCalls: 0,
            assistantReplies: 1,
          })
          expect(normal1.assistantText).toContain(acc1.id)
          expect(normal1.inputIDs).toHaveLength(2)
          expect(new Set(normal1.inputIDs).size).toBe(1)

          // Route to Account 2 (identical label!) via ModelGroup 2 -> routes to Account 2's own endpoint!
          const normal2 = yield* runOneStep(group2, "Hello conn 2")
          expect(normal2.assistantText).toContain(acc2.id)

          // R6 Case 2: Pre-output transient 503 -> automatic retry inside SessionRunner -> 1/1/1/2/2/2/0/1!
          yield* callRpc("setNextMode", { mode: "retry503" })
          const retried = yield* runOneStep(group1, "Retry 503 test")
          expect(retried).toMatchObject({
            drainTag: "Success",
            startedSteps: 1,
            endedSteps: 1,
            failedSteps: 0,
            retries: 1,
            attemptStarts: 2,
            attemptEnds: 2,
            enqueued: 1,
            delivered: 1,
            steps: 1,
            physicalAttempts: 2,
            llmStreams: 2,
            httpRequests: 2,
            auxHttpRequests: 0,
            auxCalls: 0,
            assistantReplies: 1,
          })
          expect(retried.assistantText).toContain(acc1.id)
          expect(retried.inputIDs).toHaveLength(2)
          expect(new Set(retried.inputIDs).size).toBe(1)

          // R6 Case 3: Permanent 403 -> fails on 1st attempt without blind retry!
          yield* callRpc("setNextMode", { mode: "perm403" })
          const permErr = yield* runOneStep(group1, "Forbidden 403 test")
          expect(permErr).toMatchObject({
            drainTag: "Failure",
            enqueued: 1,
            delivered: 1,
            steps: 1,
            startedSteps: 0,
            endedSteps: 0,
            failedSteps: 1,
            retries: 0,
            physicalAttempts: 1,
            attemptStarts: 1,
            attemptEnds: 1,
            llmStreams: 1,
            httpRequests: 1,
            auxHttpRequests: 0,
            auxCalls: 0,
            assistantMessages: 1,
            assistantReplies: 0,
            assistantText: "",
            attemptTerminals: [
              { status: "failed", delivery: "rejected", failure: { reason: "Authentication", status: 403 } },
            ],
          })
          expect(permErr.inputIDs).toHaveLength(2)
          expect(new Set(permErr.inputIDs).size).toBe(1)

          // M5: In-flight stream finishes while disable withdraws provider, RPC, and new requests!
          yield* callRpc("setNextMode", { mode: "slow-stream" })
          const slowSession = yield* sessionSvc.create({
            title: "In-flight disable test",
            location: { directory: location.directory },
          })
          yield* sessionSvc.switchModel({
            sessionID: slowSession.id,
            model: Model.GroupRef.make({ type: "group", groupID: group2 }),
          })
          yield* sessionSvc.prompt({ sessionID: slowSession.id, text: "slow", resume: false })
          const service = Schema.decodeUnknownSync(Schema.Struct({ running: Schema.Boolean, url: Schema.String }))(
            yield* callRpc("setServiceEnabled", { enabled: true }),
          )
          const control = yield* Effect.promise(() => originalFetch(`${service.url}/_fixture/withdrawal`))
          const reader = control.body!.getReader()
          const firstChunk = yield* bus.subscribe(SessionEvent.Text.Delta).pipe(
            Stream.filter(
              (event) => event.data.sessionID === slowSession.id && event.data.delta.includes("in-flight-"),
            ),
            Stream.runHead,
            Effect.forkScoped({ startImmediately: true }),
          )
          const inFlightFiber = yield* Effect.forkChild(runner.drain({ sessionID: slowSession.id, force: false }))
          yield* awaitWithTimeout(Fiber.join(firstChunk), "The first stream fragment did not arrive")
          const beforeWithdrawal = localLoopbackAttempts.inference
          yield* Effect.gen(function* () {
            const disabling = yield* Effect.forkChild(pluginSvc.activate([]))
            const notice = yield* awaitWithTimeout(
              Effect.promise(() => reader.read()),
              "Plugin did not reach listener shutdown",
            )
            expect(new TextDecoder().decode(notice.value)).toBe("withdrawn")
            expect(yield* providerSvc.get(Provider.ID.make("synth-pool"))).toBeUndefined()
            expect((yield* Effect.exit(callRpc("status")))._tag).toBe("Failure")
            yield* Effect.promise(() => reader.cancel())
            yield* awaitWithTimeout(Fiber.join(disabling), "Plugin did not finish withdrawing")
            yield* awaitWithTimeout(Fiber.join(inFlightFiber), "The accepted stream did not finish")
            const afterWithdrawal = yield* runOneStep(group2, "Must not reach the withdrawn instance")
            expect(afterWithdrawal.drainTag).toBe("Failure")
            expect(afterWithdrawal.httpRequests).toBe(0)
            expect(localLoopbackAttempts.inference).toBe(beforeWithdrawal)
          }).pipe(Effect.ensuring(Effect.promise(() => reader.cancel())))
          const slowMessages = yield* sessionSvc.messages({ sessionID: slowSession.id })
          const slowText = slowMessages
            .filter((m): m is Extract<typeof m, { type: "assistant" }> => m.type === "assistant")
            .flatMap((m) => m.content)
            .filter((p): p is Extract<typeof p, { type: "text" }> => p.type === "text")
            .map((p) => p.text)
            .join("")
          expect(slowText).toContain(`in-flight-finished:${acc2.id}`)

          // Re-register the same package and cycle its own listener repeatedly after withdrawal.
          yield* pluginSvc.activate([makeGen(effectPluginA, pkgA.digest, "1.0.0", "r-after-withdrawal")])
          expect(Schema.decodeUnknownSync(StatusSchema)(yield* callRpc("status")).running).toBe(false)
          const ServiceStateSchema = Schema.Struct({ running: Schema.Boolean })
          expect(
            Schema.decodeUnknownSync(ServiceStateSchema)(yield* callRpc("setServiceEnabled", { enabled: true }))
              .running,
          ).toBe(true)
          expect(
            Schema.decodeUnknownSync(ServiceStateSchema)(yield* callRpc("setServiceEnabled", { enabled: false }))
              .running,
          ).toBe(false)
          expect(
            Schema.decodeUnknownSync(ServiceStateSchema)(yield* callRpc("setServiceEnabled", { enabled: true }))
              .running,
          ).toBe(true)
          yield* pluginSvc.activate([])
          expect(yield* providerSvc.get(Provider.ID.make("synth-pool"))).toBeUndefined()

          // Still 0 external outbound attempts across the entire run!
          expect(externalAttempts).toEqual({ login: 0, renewal: 0, catalog: 0, balance: 0, inference: 0 })
        } finally {
          globalThis.fetch = originalFetch
        }
      }),
  )

  it.effect(
    "R3 four single-fault archives fail at exact stage from healthy A and recover to healthy B; M6 isolates storage by target and plugin ID",
    () =>
      Effect.gen(function* () {
        const pluginSvc = yield* Plugin.Service
        const rpcSvc = yield* Rpc.Service

        const healthyA = yield* Effect.promise(() =>
          packSyntheticManagedArchive({ version: "1.0.0", serverCode: healthySyntheticServerCode }),
        )
        const healthyB = yield* Effect.promise(() =>
          packSyntheticManagedArchive({ version: "2.0.0", serverCode: healthySyntheticServerCode }),
        )

        const faultImport = yield* Effect.promise(() =>
          packSyntheticManagedArchive({
            version: "1.9.0-fault.import",
            serverCode: `import { missing } from "./nonexistent.js"\nexport default { id: "synth.pool.server", setup() { void missing } }\n`,
          }),
        )
        const faultSetup = yield* Effect.promise(() =>
          packSyntheticManagedArchive({
            version: "1.9.0-fault.setup",
            serverCode: `import { Plugin } from "@omnixa/plugin"\nexport default Plugin.define({ id: "synth.pool.server", setup() { throw new Error("fault: setup failure") } })\n`,
          }),
        )
        const faultTransform = yield* Effect.promise(() =>
          packSyntheticManagedArchive({
            version: "1.9.0-fault.transform",
            serverCode: `import { Plugin } from "@omnixa/plugin"\nexport default Plugin.define({ id: "synth.pool.server", async setup(ctx) { await ctx.provider.transform(() => { throw new Error("fault: transform replay failure") }) } })\n`,
          }),
        )
        const faultRenderer = yield* Effect.promise(() =>
          packSyntheticManagedArchive({
            version: "1.9.0-fault.renderer",
            serverCode: healthySyntheticServerCode,
            rendererCode: `exports.default = function () { throw new Error("fault: renderer mount failure") }\n`,
          }),
        )

        const defA = fromPromise(yield* Effect.promise(() => importPluginDefinition(healthyA.entryPath)))
        const defB = fromPromise(yield* Effect.promise(() => importPluginDefinition(healthyB.entryPath)))

        const mkGen = (def: typeof defA, digest: string, version: string, rev: string): Plugin.Generation => ({
          ...def,
          revision: rev,
          managedPackage: {
            id: "synth.pool",
            digest,
            version,
            current: () => true,
          },
        })

        // 1. Import fault from healthy A -> fails at import stage, A remains intact.
        yield* pluginSvc.activate([mkGen(defA, healthyA.digest, "1.0.0", "r1")])
        const importExit = yield* Effect.exit(Effect.tryPromise(() => importPluginDefinition(faultImport.entryPath)))
        expect(importExit._tag).toBe("Failure")
        expect((yield* pluginSvc.activeManaged(defA.id))?.managedPackage?.digest).toBe(healthyA.digest)

        // 2. Setup fault -> fault fails to activate; Core keeps previous healthy A active (not faultSetup!).
        const defSetup = fromPromise(yield* Effect.promise(() => importPluginDefinition(faultSetup.entryPath)))
        yield* pluginSvc.activate([mkGen(defSetup, faultSetup.digest, "1.9.0-fault.setup", "r2")])
        expect((yield* pluginSvc.activeManaged(defSetup.id))?.managedPackage?.digest).toBe(healthyA.digest)
        yield* pluginSvc.activate([mkGen(defA, healthyA.digest, "1.0.0", "r3")])
        expect((yield* pluginSvc.activeManaged(defA.id))?.managedPackage?.digest).toBe(healthyA.digest)

        // 3. Transform replay fault -> fails during transform replay (activeManaged becomes undefined, never reports faultTransform active), restore A succeeds!
        const defTransform = fromPromise(yield* Effect.promise(() => importPluginDefinition(faultTransform.entryPath)))
        yield* pluginSvc.activate([mkGen(defTransform, faultTransform.digest, "1.9.0-fault.transform", "r4")])
        expect(yield* pluginSvc.activeManaged(defTransform.id)).toBeUndefined()
        yield* pluginSvc.activate([mkGen(defA, healthyA.digest, "1.0.0", "r5")])
        expect((yield* pluginSvc.activeManaged(defA.id))?.managedPackage?.digest).toBe(healthyA.digest)

        // 4. Renderer-only fault -> backend server activates cleanly, ONLY renderer throws on mount!
        const defRendererSrv = fromPromise(yield* Effect.promise(() => importPluginDefinition(faultRenderer.entryPath)))
        yield* pluginSvc.activate([mkGen(defRendererSrv, faultRenderer.digest, "1.9.0-fault.renderer", "r6")])
        expect((yield* pluginSvc.activeManaged(defRendererSrv.id))?.managedPackage?.digest).toBe(faultRenderer.digest)
        const rendererFile = faultRenderer.files.find((f) => f.path === "renderer.cjs")!
        const rendererMod: { exports: { default?: () => void } } = { exports: {} }
        new Function("exports", "module", rendererFile.data.toString("utf8"))(rendererMod.exports, rendererMod)
        expect(() => rendererMod.exports.default?.()).toThrow("fault: renderer mount failure")

        // Switch to healthy B -> activates cleanly and retains M6 data written under A!
        yield* pluginSvc.activate([mkGen(defA, healthyA.digest, "1.0.0", "r7")])
        yield* rpcSvc.call("synth.pool.rpc", "addAccount", { label: "M6 Retained" })
        yield* pluginSvc.activate([mkGen(defB, healthyB.digest, "2.0.0", "r8")])
        const statusB = Schema.decodeUnknownSync(
          Schema.Struct({ accounts: Schema.Array(Schema.Struct({ label: Schema.String })) }),
        )(yield* rpcSvc.call("synth.pool.rpc", "status", {}))
        expect(statusB.accounts.some((a) => a.label === "M6 Retained")).toBe(true)

        // Unloading and registering the same package identity again reads its retained Core KV state.
        yield* pluginSvc.activate([])
        yield* pluginSvc.activate([mkGen(defB, healthyB.digest, "2.0.0", "r9")])
        const statusAfterReload = Schema.decodeUnknownSync(
          Schema.Struct({ accounts: Schema.Array(Schema.Struct({ label: Schema.String })) }),
        )(yield* rpcSvc.call("synth.pool.rpc", "status", {}))
        expect(statusAfterReload.accounts.some((a) => a.label === "M6 Retained")).toBe(true)

        // Different plugin ID (different origin/package) cannot read synth.pool's KV storage!
        const foreignArchive = yield* Effect.promise(() =>
          packSyntheticManagedArchive({
            id: "foreign.pool",
            version: "1.0.0",
            serverCode: `
              import { Schema } from "effect"
              import { Plugin, Rpc } from "@omnixa/plugin"
              const def = Rpc.define({
                id: "foreign.pool.rpc",
                methods: {
                  peek: {
                    input: Schema.toStandardSchemaV1(Schema.Struct({})),
                    output: Schema.toStandardSchemaV1(Schema.Struct({ found: Schema.Boolean })),
                  },
                },
                events: {},
              })
              export default Plugin.define({
                id: "foreign.pool.server",
                async setup(ctx) {
                  const reg = await ctx.rpc.register(def, {
                    peek: async () => ({ found: (await ctx.storage.get("accounts:" + ctx.location.directory)) !== undefined }),
                  })
                  return async () => { await reg.dispose() }
                },
              })
            `,
          }),
        )
        const defForeign = fromPromise(yield* Effect.promise(() => importPluginDefinition(foreignArchive.entryPath)))
        yield* pluginSvc.activate([{ ...defForeign, revision: "rf1" }, mkGen(defB, healthyB.digest, "2.0.0", "r8")])
        const peek = Schema.decodeUnknownSync(Schema.Struct({ found: Schema.Boolean }))(
          yield* rpcSvc.call("foreign.pool.rpc", "peek", {}),
        )
        expect(peek.found).toBe(false)
        yield* pluginSvc.activate([])
      }),
  )

  it.effect("M6 retains synthetic pool KV and WorkBuddy SQLite references across project and source identities", () =>
    Effect.gen(function* () {
      const scratch = yield* Effect.promise(() => mkdtemp(path.join(tmpdir(), "omnixa-m6-sqlite-")))
      try {
        const kv = yield* KV.Service
        const projectA = path.join(scratch, "project-a")
        const projectB = path.join(scratch, "project-b")
        const projectAKey = (key: string) => `${key}:${projectA}`
        const projectBKey = (key: string) => `${key}:${projectB}`
        const workBuddyReferenceKey = (directory: string) => `workbuddy:store:${JSON.stringify([null, directory])}`
        const workBuddyPluginStorage = storage(kv, "omnixa.model-pool")
        const accountPoolStorage = storage(kv, "synthetic.account-pool.server")
        const separateSourceStorage = storage(kv, "thirdparty.model-pool")
        const workBuddyRefA = "11111111-1111-4111-8111-111111111111"
        const workBuddyRefB = "22222222-2222-4222-8222-222222222222"
        const accountsA = [{ id: "wb-1", label: "Synthetic A", enabled: true, status: "active" }]
        const accountsB = [{ id: "wb-2", label: "Synthetic B", enabled: true, status: "active" }]

        yield* accountPoolStorage.set(projectAKey("accounts"), accountsA)
        yield* accountPoolStorage.set(projectAKey("preferences"), { accountID: "wb-1", model: "native" })
        yield* accountPoolStorage.set(projectAKey("recent-logs"), [{ id: "log-a", outcome: "ok" }])
        yield* accountPoolStorage.set(projectBKey("accounts"), accountsB)
        expect(yield* accountPoolStorage.get(projectBKey("accounts"))).toEqual(accountsB)
        expect(yield* accountPoolStorage.get(projectAKey("accounts"))).toEqual(accountsA)

        yield* workBuddyPluginStorage.set(workBuddyReferenceKey(projectA), workBuddyRefA)
        yield* workBuddyPluginStorage.set(workBuddyReferenceKey(projectB), workBuddyRefB)
        const reauthorizedStorage = storage(kv, "omnixa.model-pool")
        expect(yield* reauthorizedStorage.get(workBuddyReferenceKey(projectA))).toBe(workBuddyRefA)
        expect(yield* reauthorizedStorage.get(workBuddyReferenceKey(projectB))).toBe(workBuddyRefB)
        expect(yield* separateSourceStorage.get(workBuddyReferenceKey(projectA))).toBeUndefined()
        yield* separateSourceStorage.set(workBuddyReferenceKey(projectA), "33333333-3333-4333-8333-333333333333")
        expect(yield* reauthorizedStorage.get(workBuddyReferenceKey(projectA))).toBe(workBuddyRefA)

        const stateDirectory = path.join(scratch, "state", "omnixa", "model-pool")
        yield* Effect.promise(() => mkdir(stateDirectory, { recursive: true }))
        const dbPathA = path.join(stateDirectory, `${workBuddyRefA}.sqlite`)
        const dbPathB = path.join(stateDirectory, `${workBuddyRefB}.sqlite`)
        const createWorkBuddyDatabase = (filename: string, account: { id: string; label: string }) => {
          const db = new Database(filename, { strict: true })
          db.run("PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;")
          db.run(`
            CREATE TABLE account (
              id TEXT NOT NULL PRIMARY KEY,
              label TEXT NOT NULL,
              enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
              status TEXT NOT NULL CHECK (status IN ('active', 'expired', 'exhausted')),
              created_at INTEGER NOT NULL
            );
            CREATE TABLE credential (
              account_id TEXT NOT NULL PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE,
              subject TEXT NOT NULL UNIQUE,
              access_token TEXT NOT NULL,
              refresh_token TEXT,
              refresh_token_invalid INTEGER NOT NULL DEFAULT 0 CHECK (refresh_token_invalid IN (0, 1)),
              expires_at INTEGER,
              refresh_expires_at INTEGER,
              domain TEXT,
              enterprise_id TEXT
            );
          `)
          db.run("INSERT INTO account (id, label, enabled, status, created_at) VALUES (?, ?, 1, 'active', ?)", [
            account.id,
            account.label,
            1,
          ])
          db.run("INSERT INTO credential (account_id, subject, access_token) VALUES (?, ?, ?)", [
            account.id,
            `synthetic-subject-${account.id}`,
            `synthetic-access-token-${account.id}`,
          ])
          db.close()
        }
        createWorkBuddyDatabase(dbPathA, accountsA[0])
        createWorkBuddyDatabase(dbPathB, accountsB[0])

        const reopenedA = new Database(dbPathA, { readonly: true, strict: true })
        const retainedA = reopenedA
          .query<
            { id: string; label: string; enabled: number; status: string },
            [string]
          >(`SELECT a.id, a.label, a.enabled, a.status FROM account a JOIN credential c ON c.account_id = a.id WHERE a.id = ?`)
          .get("wb-1")
        reopenedA.close()
        expect(retainedA).toEqual({ id: "wb-1", label: "Synthetic A", enabled: 1, status: "active" })

        const reopenedB = new Database(dbPathB, { readonly: true, strict: true })
        const accountAInB = reopenedB.query<{ id: string }, [string]>("SELECT id FROM account WHERE id = ?").get("wb-1")
        reopenedB.close()
        expect(accountAInB).toBeNull()
        expect(yield* reauthorizedStorage.get(workBuddyReferenceKey(projectA))).toBe(workBuddyRefA)
        expect(yield* accountPoolStorage.get(projectAKey("preferences"))).toEqual({
          accountID: "wb-1",
          model: "native",
        })
        expect(yield* accountPoolStorage.get(projectAKey("recent-logs"))).toEqual([{ id: "log-a", outcome: "ok" }])
      } finally {
        yield* Effect.promise(() => rm(scratch, { recursive: true, force: true }))
      }
    }),
  )
})
