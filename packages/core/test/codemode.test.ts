import { describe, expect } from "bun:test"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Watcher } from "@omnixa/core/filesystem/watcher"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Config } from "@omnixa/core/config"
import { Location } from "@omnixa/core/location"
import { Permission } from "@omnixa/core/permission"
import { Sandbox } from "@omnixa/core/sandbox/index"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { Tool } from "@omnixa/core/tool"
import { Document, Info as ConfigInfo } from "@omnixa/schema/config"
import { ConfigSandbox } from "@omnixa/schema/config/sandbox"
import { Cause, Deferred, Effect, Exit, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import type { Info } from "@omnixa/schema/tool"
import { it } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { toolIdentity } from "./lib/tool"

const toolNode = AppNodeBuilder.build(Tool.node, [
  Location.node.replace(Location.boundNode({ directory: AbsolutePath.make("/project") })),
  Watcher.node.replace(Watcher.configured({ enabled: false })),
])

describe("CodeMode", () => {
  it.effect("owns registrations, execute, and catalog materialization", () =>
    Effect.gen(function* () {
      const tools = yield* Tool.Service
      yield* tools.transform((editor) => {
        editor.namespace({ name: "empty", description: "No tools registered yet" })
        editor.add({
          name: "echo",
          description: "Echo text",
          input: Schema.Struct({ text: Schema.String }),
          output: Schema.String,
          options: { pinned: true },
          execute: ({ text }) => Effect.succeed({ output: text }),
        })
      })

      const snapshot = yield* tools.snapshot()
      expect(snapshot.definitions.some((tool) => tool.name === "execute")).toBe(true)
      expect(snapshot.codeModeCatalog).toStrictEqual({
        tools: [
          {
            type: "tool",
            name: "echo",
            description: "Echo text",
            signature: "tools.echo({\n  text: string,\n}): Promise<string>",
            pinned: true,
          },
          {
            type: "namespace",
            name: "empty",
            description: "No tools registered yet",
            tools: [],
          },
        ],
      })
    }).pipe(Effect.scoped, Effect.provide(toolNode)),
  )

  it.effect("renders Effect numbers in built-in tool signatures as number", () =>
    Effect.gen(function* () {
      const tools = yield* Tool.Service
      const ref = Schema.String.annotate({ identifier: "Ref", description: "Element ref" })
      const sentinel = Schema.Literals(["NaN", "Infinity", "-Infinity"])
      const Measure = {
        name: "measure",
        description: "Measure",
        input: Schema.Struct({ ref, amount: Schema.Number, sentinel }),
        output: Schema.Struct({ exit: Schema.optionalKey(Schema.Number), sentinel }),
        execute: () => Effect.succeed({ output: { exit: 0, sentinel: "NaN" as const } }),
      } satisfies Info<any, any>
      yield* tools.transform((editor) => {
        editor.add(Measure)
        editor.add({ ...Measure, name: "direct", options: { codemode: false } })
      })

      const snapshot = yield* tools.snapshot()
      expect(snapshot.codeModeCatalog?.tools).toEqual([
        {
          type: "tool",
          name: "measure",
          description: "Measure",
          signature: [
            "tools.measure({",
            "  /** Element ref */",
            "  ref: string,",
            "  amount: number,",
            '  sentinel: "NaN" | "Infinity" | "-Infinity",',
            "}): Promise<{",
            "  exit?: number,",
            '  sentinel: "NaN" | "Infinity" | "-Infinity",',
            "}>",
          ].join("\n"),
          pinned: false,
        },
      ])
      // Provider definitions keep Effect's plain JSON Schema encoding.
      const direct = JSON.stringify(snapshot.definitions.find((tool) => tool.name === "direct"))
      expect(direct).toContain('{"anyOf":[{"type":"number"},{"type":"string","enum":["Infinity","-Infinity","NaN"]}]}')
      expect(direct).not.toContain("$ref")
    }).pipe(Effect.scoped, Effect.provide(toolNode)),
  )

  it.live("rejects file:// URLs, enforces execute/webfetch permissions, and tunnels user declines", () =>
    Effect.gen(function* () {
      const tools = yield* Tool.Service
      yield* tools.transform((editor) => {
        editor.add({
          name: "echo",
          description: "Echo text",
          input: Schema.Struct({ text: Schema.String }),
          output: Schema.String,
          execute: ({ text }) => Effect.succeed({ output: text }),
        })
      })
      const sessionID = Session.ID.make("ses_codemode_test")
      const unauthenticated = yield* tools.snapshot()
      const fileResult = yield* unauthenticated.execute({
        sessionID,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-file-fetch",
          name: "execute",
          input: { code: `const res = await fetch("file:///etc/hosts"); return await res.text()` },
        },
      })
      expect(fileResult.output).toMatchObject({
        error: true,
        output: expect.stringContaining("URL must use http:// or https://"),
        toolCalls: [{ tool: "fetch", status: "error", input: { method: "GET", url: "file:///etc/hosts" } }],
      })

      const httpUnauth = yield* unauthenticated.execute({
        sessionID,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-http-unauth",
          name: "execute",
          input: { code: `return await fetch("https://example.com")` },
        },
      })
      expect(httpUnauth.output).toMatchObject({
        error: true,
        output: expect.stringContaining("Permission service is required for Code Mode fetch"),
      })

      const assertions: Permission.AssertInput[] = []
      let mode: "deny-webfetch" | "decline-webfetch" = "deny-webfetch"
      const permission = yield* Effect.provide(
        Permission.Service,
        permissionLayer({
          assert: (input) =>
            Effect.gen(function* () {
              assertions.push(input)
              if (mode === "deny-webfetch" && input.action === "webfetch") {
                return yield* new Permission.BlockedError({
                  rules: [],
                  permission: input.action,
                  resources: input.resources,
                })
              }
              if (mode === "decline-webfetch" && input.action === "webfetch") {
                return yield* Effect.die(new Permission.DeclinedError())
              }
              return undefined
            }),
        }),
      )

      const disabledExecuteSnapshot = yield* tools.snapshot(
        [{ action: "execute", resource: "*", effect: "deny" }],
        undefined,
        permission,
      )
      const deniedExecute = yield* disabledExecuteSnapshot
        .execute({
          sessionID,
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "call-deny-execute",
            name: "execute",
            input: { code: `return 42` },
          },
        })
        .pipe(Effect.flip)
      expect(deniedExecute.message).toContain('No tool named "execute" is currently available')

      const guarded = yield* tools.snapshot(undefined, undefined, permission)
      const deniedFetch = yield* guarded.execute({
        sessionID,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-deny-fetch",
          name: "execute",
          input: { code: `return await fetch("https://example.com/data")` },
        },
      })
      expect(assertions.map((item) => [item.action, item.resources])).toEqual([
        ["webfetch", ["https://example.com/data"]],
      ])
      expect(deniedFetch.output).toMatchObject({
        error: true,
        output: expect.stringContaining("Permission denied: webfetch"),
      })

      assertions.length = 0
      mode = "decline-webfetch"
      const declinedExit = yield* Effect.exit(
        guarded.execute({
          sessionID,
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "call-decline-fetch",
            name: "execute",
            input: { code: `try { await fetch("https://example.com/secret") } catch {} return "swallowed"` },
          },
        }),
      )
      expect(Exit.isFailure(declinedExit) && Cause.squash(declinedExit.cause)).toBeInstanceOf(Permission.DeclinedError)
    }).pipe(Effect.scoped, Effect.provide(toolNode)),
  )

  for (const mode of ["deny", "decline"] as const) {
    it.live(`authorizes a redirect destination before sending it a request (${mode})`, () =>
      Effect.gen(function* () {
        const observed: string[] = []
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: (request) => {
                const pathname = new URL(request.url).pathname
                observed.push(`request:${pathname}`)
                return pathname === "/start"
                  ? new Response(null, { status: 302, headers: { location: "/finish" } })
                  : new Response("finished")
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        )
        const permission = yield* Effect.provide(
          Permission.Service,
          permissionLayer({
            assert: (input) =>
              Effect.gen(function* () {
                if (input.action !== "webfetch") return
                const pathname = new URL(input.resources[0]).pathname
                observed.push(`authorize:${pathname}`)
                if (pathname !== "/finish") return
                if (mode === "decline") {
                  yield* Effect.die(new Permission.DeclinedError())
                  return
                }
                yield* new Permission.BlockedError({
                  rules: [],
                  permission: input.action,
                  resources: input.resources,
                })
              }),
          }),
        )
        const tools = yield* Tool.Service
        const snapshot = yield* tools.snapshot(undefined, undefined, permission)
        const result = yield* snapshot
          .execute({
            sessionID: Session.ID.make("ses_codemode_redirect"),
            ...toolIdentity,
            call: {
              type: "tool-call",
              id: "call-redirect",
              name: "execute",
              input: {
                code: `return await (await fetch(${JSON.stringify(new URL("/start", server.url).href)})).text()`,
              },
            },
          })
          .pipe(Effect.exit)

        expect(observed).toEqual(["authorize:/start", "request:/start", "authorize:/finish"])
        if (mode === "decline") {
          expect(Exit.isFailure(result) && Cause.squash(result.cause)).toBeInstanceOf(Permission.DeclinedError)
          return
        }
        expect(Exit.isSuccess(result) && result.value.output).toMatchObject({
          error: true,
          output: expect.stringContaining("Permission denied: webfetch"),
        })
      }).pipe(Effect.scoped, Effect.provide(toolNode)),
    )
  }

  it.live("blocks sandbox-denied redirect destinations so the denied server receives zero requests", () =>
    Effect.gen(function* () {
      const observed: string[] = []
      let deniedHits = 0
      const deniedServer = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch: () => {
              deniedHits++
              return new Response("secret")
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const startServer = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch: (request) => {
              const pathname = new URL(request.url).pathname
              observed.push(`start:${pathname}`)
              return new Response(null, {
                status: 302,
                headers: { location: `http://localhost:${deniedServer.port}/secret` },
              })
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const sandboxToolNode = AppNodeBuilder.build(LayerNode.group([Tool.node, Sandbox.node]), [
        Location.node.replace(Location.boundNode({ directory: AbsolutePath.make("/project") })),
        Config.node.replace(
          Config.testLayer([
            new Document({
              type: "document",
              origin: "global",
              info: new ConfigInfo({
                sandbox: new ConfigSandbox.Info({
                  mode: "workspace-write",
                  network: {
                    mode: "allowlist",
                    allowedDomains: ["127.0.0.1"],
                    deniedDomains: ["localhost"],
                    strictAllowlist: true,
                  },
                }),
              }),
            }),
          ]),
        ),
      ])
      const permission = yield* Effect.provide(Permission.Service, permissionLayer({ assert: () => Effect.void }))
      const result = yield* Effect.gen(function* () {
        const tools = yield* Tool.Service
        const sandbox = yield* Sandbox.Service
        const snapshot = yield* tools.snapshot(undefined, undefined, permission, sandbox)
        return yield* snapshot.execute({
          sessionID: Session.ID.make("ses_codemode_sandbox_redirect"),
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "call-sandbox-redirect",
            name: "execute",
            input: {
              code: `return await (await fetch(${JSON.stringify(new URL("/start", startServer.url).href)})).text()`,
            },
          },
        })
      }).pipe(Effect.scoped, Effect.provide(sandboxToolNode))

      expect(observed).toEqual(["start:/start"])
      expect(deniedHits).toBe(0)
      expect(result.output).toMatchObject({
        error: true,
        output: expect.stringContaining("Blocked by sandbox policy"),
      })
    }),
  )

  it.live("preserves fetch method, body, headers and response identity through approved redirects", () =>
    Effect.gen(function* () {
      const received: Array<{
        pathname: string
        method: string
        body: string
        contentType: string | null
        marker: string | null
      }> = []
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch: async (request) => {
              const pathname = new URL(request.url).pathname
              if (pathname.startsWith("/start/"))
                return new Response(null, {
                  status: Number(pathname.split("/").at(-1)),
                  headers: { location: pathname.replace("/start/", "/finish/") },
                })
              received.push({
                pathname,
                method: request.method,
                body: await request.text(),
                contentType: request.headers.get("content-type"),
                marker: request.headers.get("x-marker"),
              })
              return new Response("finished")
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const assertions: Permission.AssertInput[] = []
      const permission = yield* Effect.provide(
        Permission.Service,
        permissionLayer({
          assert: (input) =>
            Effect.sync(() => {
              assertions.push(input)
            }),
        }),
      )
      const tools = yield* Tool.Service
      const snapshot = yield* tools.snapshot(undefined, undefined, permission)
      yield* Effect.forEach([301, 302, 303, 307, 308], (status) =>
        Effect.gen(function* () {
          const initial = new URL(`/start/${status}`, server.url).href
          const final = new URL(`/finish/${status}`, server.url).href
          const result = yield* snapshot.execute({
            sessionID: Session.ID.make("ses_codemode_redirect_methods"),
            ...toolIdentity,
            call: {
              type: "tool-call",
              id: `call-redirect-${status}`,
              name: "execute",
              input: {
                code: `const response = await fetch(${JSON.stringify(initial)}, { method: "POST", headers: { "content-type": "text/plain", "x-marker": "retained" }, body: "payload" }); return { body: await response.text(), url: response.url, redirected: response.redirected, status: response.status }`,
              },
            },
          })
          expect(result.output).toMatchObject({
            output: JSON.stringify({ body: "finished", url: final, redirected: true, status: 200 }, null, 2),
          })
          expect(
            assertions
              .filter((input) => input.action === "webfetch")
              .slice(-2)
              .map((input) => input.resources),
          ).toEqual([[initial], [final]])
        }),
      )
      expect(received).toEqual(
        [301, 302, 303, 307, 308].map((status) => ({
          pathname: `/finish/${status}`,
          method: status === 307 || status === 308 ? "POST" : "GET",
          body: status === 307 || status === 308 ? "payload" : "",
          contentType: status === 307 || status === 308 ? "text/plain" : null,
          marker: "retained",
        })),
      )
    }).pipe(Effect.scoped, Effect.provide(toolNode)),
  )

  it.live("drops origin credentials when an approved redirect changes origin", () =>
    Effect.gen(function* () {
      const received: Array<{ authorization: string | null; cookie: string | null; marker: string | null }> = []
      const destination = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch: (request) => {
              received.push({
                authorization: request.headers.get("authorization"),
                cookie: request.headers.get("cookie"),
                marker: request.headers.get("x-marker"),
              })
              return new Response("finished")
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const initial = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch: () => new Response(null, { status: 302, headers: { location: destination.url.href } }),
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const permission = yield* Effect.provide(Permission.Service, permissionLayer({ assert: () => Effect.void }))
      const tools = yield* Tool.Service
      const snapshot = yield* tools.snapshot(undefined, undefined, permission)
      const result = yield* snapshot.execute({
        sessionID: Session.ID.make("ses_codemode_redirect_origin"),
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-redirect-origin",
          name: "execute",
          input: {
            code: `return await (await fetch(${JSON.stringify(initial.url.href)}, { headers: { authorization: "Bearer test-only", cookie: "test-only=1", "x-marker": "retained" } })).text()`,
          },
        },
      })
      expect(result.output).toMatchObject({ output: "finished" })
      expect(received).toEqual([{ authorization: null, cookie: null, marker: "retained" }])
    }).pipe(Effect.scoped, Effect.provide(toolNode)),
  )

  it.live("stops a redirect chain after twenty followed responses", () =>
    Effect.gen(function* () {
      const received: string[] = []
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch: (request) => {
              const pathname = new URL(request.url).pathname
              received.push(pathname)
              return new Response(null, { status: 302, headers: { location: `/${Number(pathname.slice(1)) + 1}` } })
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const assertions: Permission.AssertInput[] = []
      const permission = yield* Effect.provide(
        Permission.Service,
        permissionLayer({
          assert: (input) =>
            Effect.sync(() => {
              assertions.push(input)
            }),
        }),
      )
      const tools = yield* Tool.Service
      const snapshot = yield* tools.snapshot(undefined, undefined, permission)
      const result = yield* snapshot.execute({
        sessionID: Session.ID.make("ses_codemode_redirect_limit"),
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-redirect-limit",
          name: "execute",
          input: { code: `return await fetch(${JSON.stringify(new URL("/0", server.url).href)})` },
        },
      })
      expect(result.output).toMatchObject({ error: true, output: expect.stringContaining("Too many redirects") })
      expect(received).toEqual(Array.from({ length: 21 }, (_, index) => `/${index}`))
      expect(assertions.filter((input) => input.action === "webfetch")).toHaveLength(21)
    }).pipe(Effect.scoped, Effect.provide(toolNode)),
  )

  it.effect("shares one request timeout across redirect approvals", () =>
    Effect.gen(function* () {
      const second = yield* Deferred.make<void>()
      const third = yield* Deferred.make<void>()
      const received: string[] = []
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch: (request) => {
              const pathname = new URL(request.url).pathname
              received.push(pathname)
              return new Response(null, {
                status: 302,
                headers: { location: pathname === "/start" ? "/second" : "/third" },
              })
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const permission = yield* Effect.provide(
        Permission.Service,
        permissionLayer({
          assert: (input) =>
            Effect.gen(function* () {
              if (input.action !== "webfetch") return
              const pathname = new URL(input.resources[0]).pathname
              if (pathname === "/second") {
                yield* Deferred.succeed(second, undefined)
                yield* Effect.sleep("20 seconds")
              }
              if (pathname === "/third") {
                yield* Deferred.succeed(third, undefined)
                yield* Effect.sleep("20 seconds")
              }
            }),
        }),
      )
      const tools = yield* Tool.Service
      const snapshot = yield* tools.snapshot(undefined, undefined, permission)
      const running = yield* snapshot
        .execute({
          sessionID: Session.ID.make("ses_codemode_redirect_timeout"),
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "call-redirect-timeout",
            name: "execute",
            input: { code: `return await fetch(${JSON.stringify(new URL("/start", server.url).href)})` },
          },
        })
        .pipe(Effect.forkChild)
      yield* Deferred.await(second)
      yield* TestClock.adjust("20 seconds")
      yield* Deferred.await(third)
      yield* TestClock.adjust("10 seconds")
      const result = yield* Fiber.join(running)
      expect(result.output).toMatchObject({ error: true, output: expect.stringContaining("Request timed out") })
      expect(received).toEqual(["/start", "/second"])
    }).pipe(Effect.scoped, Effect.provide(toolNode)),
  )
})
