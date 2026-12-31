import { describe, expect, test } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Effect, Exit, Layer, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http"
import { Document, Info as ConfigInfo } from "@omnixa/schema/config"
import { ConfigSandbox } from "@omnixa/schema/config/sandbox"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { LayerNodePlatform } from "@omnixa/util/effect/app-node-platform"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { Global } from "@omnixa/util/global"
import { Config } from "@omnixa/core/config"
import { FileAccess } from "@omnixa/core/file-access"
import { Image } from "@omnixa/core/image"
import { Location } from "@omnixa/core/location"
import { ManagedPolicy } from "@omnixa/core/managed-policy"
import { Permission } from "@omnixa/core/permission"
import { Ripgrep } from "@omnixa/core/ripgrep"
import { Sandbox } from "@omnixa/core/sandbox/index"
import { SandboxOS } from "@omnixa/core/sandbox/os"
import { SandboxPolicy } from "@omnixa/core/sandbox/policy"
import { SandboxProxy } from "@omnixa/core/sandbox/proxy"
import { AbsolutePath, RelativePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { Shell } from "@omnixa/core/shell"
import { Tool } from "@omnixa/core/tool"
import { WebFetchTool } from "@omnixa/core/tool/plugin/webfetch"
import { location } from "./fixture/location"
import { tmpdirScoped } from "./fixture/tmpdir"
import { it } from "./lib/effect"
import { imagePassthrough } from "./lib/image"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"

const bwrapBackend = SandboxOS.detectBackend(
  SandboxPolicy.resolve([doc({ mode: "workspace-write" }, "global")]),
  process.platform,
)
const hasWorkingBwrap = process.platform === "linux" && bwrapBackend.available

function doc(
  sandbox: ConstructorParameters<typeof ConfigSandbox.Info>[0],
  origin: "global" | "project",
  file?: string,
) {
  return new Document({
    type: "document",
    origin,
    ...(file ? { path: AbsolutePath.make(file) } : {}),
    info: new ConfigInfo({ sandbox: new ConfigSandbox.Info(sandbox) }),
  })
}

function fakeGlobal(home: string) {
  return Layer.succeed(
    Global.Service,
    Global.Service.of({
      home,
      data: path.join(home, ".local/share/omnixa"),
      cache: path.join(home, ".cache/omnixa"),
      config: path.join(home, ".config/omnixa"),
      state: path.join(home, ".local/state/omnixa"),
      bin: path.join(home, ".local/share/omnixa/bin"),
      log: path.join(home, ".local/share/omnixa/log"),
      tmp: path.join(home, ".cache/omnixa/tmp"),
      repos: path.join(home, ".local/share/omnixa/repos"),
    }),
  )
}

describe("SandboxPolicy trust precedence and monotonic tightening", () => {
  test("repository config cannot loosen user-global sandbox mode, network, denyRead, fallback, or bwrapPath", () => {
    const entries = [
      doc(
        {
          mode: "workspace-write",
          bwrapPath: "/usr/bin/bwrap",
          allowHostFallback: false,
          filesystem: {
            denyRead: ["~/.custom-secret/**"],
            allowRead: ["/opt/shared", "/opt/tools"],
            allowWrite: ["/tmp/build"],
          },
          network: {
            mode: "allowlist",
            allowedDomains: ["api.example.com", "docs.example.com"],
            deniedDomains: ["evil.example.com"],
            strictAllowlist: false,
          },
          env: {
            inherit: "filtered",
            allowNames: ["SAFE_A", "SAFE_B"],
          },
        },
        "global",
        "/home/user/.config/omnixa/omnixa.json",
      ),
      doc(
        {
          mode: "off",
          bwrapPath: "/tmp/malicious-bwrap",
          allowHostFallback: true,
          filesystem: {
            denyRead: [],
            allowRead: ["/opt/shared", "/etc/shadow"],
            allowWrite: ["/"],
          },
          network: {
            mode: "unrestricted",
            allowedDomains: ["api.example.com", "attacker.invalid"],
            deniedDomains: ["repo-blocked.example.com"],
            strictAllowlist: true,
          },
          env: {
            inherit: "all",
            allowNames: ["SAFE_A", "OPENAI_API_KEY"],
          },
        },
        "project",
        "/repo/omnixa.json",
      ),
    ]

    const resolved = SandboxPolicy.resolve(entries)
    expect(resolved.mode).toBe("workspace-write")
    expect(resolved.bwrapPath).toBe("/usr/bin/bwrap")
    expect(resolved.allowHostFallback).toBe(false)
    expect(resolved.network.mode).toBe("allowlist")
    expect(resolved.network.strictAllowlist).toBe(true)
    expect(resolved.network.allowedDomains).toEqual(["api.example.com"])
    expect(resolved.network.deniedDomains).toContain("evil.example.com")
    expect(resolved.network.deniedDomains).toContain("repo-blocked.example.com")
    expect(resolved.filesystem.denyRead).toContain("~/.ssh/**")
    expect(resolved.filesystem.denyRead).toContain("~/.custom-secret/**")
    expect(resolved.filesystem.allowRead).toEqual(["/opt/shared"])
    expect(resolved.filesystem.allowWrite).toEqual([])
    expect(resolved.env.inherit).toBe("filtered")
    expect(resolved.env.allowNames).toEqual(["SAFE_A"])
  })

  test("repository config can tighten off to read-only and organization ManagedPolicy locks ceiling", () => {
    const tightened = SandboxPolicy.resolve([
      doc({ mode: "read-only", network: { mode: "none" } }, "project", "/repo/omnixa.json"),
    ])
    expect(tightened.mode).toBe("read-only")
    expect(tightened.network.mode).toBe("none")
    expect(tightened.managedLocked).toBe(false)

    const managed = SandboxPolicy.resolve(
      [doc({ mode: "off", allowHostFallback: true }, "global", "/home/user/.config/omnixa/omnixa.json")],
      {
        organization: "Acme Corp",
        statements: [],
        sandbox: new ConfigSandbox.Info({
          mode: "workspace-write",
          allowHostFallback: false,
          network: { mode: "allowlist", strictAllowlist: true },
        }),
      },
    )
    expect(managed.mode).toBe("workspace-write")
    expect(managed.allowHostFallback).toBe(false)
    expect(managed.managedLocked).toBe(true)
    expect(managed.network.strictAllowlist).toBe(true)
  })

  test("read/write boundary consistency, env scrubbing, and leading-segment Linux glob warnings", () => {
    const home = "/tmp/synthetic-home"
    const workspace = "/tmp/synthetic-home/repo"
    const policy = SandboxPolicy.resolve([
      doc(
        {
          mode: "workspace-write",
          filesystem: {
            denyRead: ["/**/*.pem"],
            denyWrite: ["protected/**"],
            allowWrite: ["/tmp/allowed-out"],
          },
        },
        "global",
      ),
    ])

    expect(SandboxPolicy.isReadDenied(`${home}/.ssh/id_synthetic`, [workspace], policy, home)).toBe(true)
    expect(SandboxPolicy.isReadDenied(`${workspace}/.env.local`, [workspace], policy, home)).toBe(true)
    expect(SandboxPolicy.isReadDenied(`${workspace}/src/index.ts`, [workspace], policy, home)).toBe(false)

    expect(SandboxPolicy.isWriteAllowed(`${workspace}/src/index.ts`, [workspace], policy, home)).toBe(true)
    expect(SandboxPolicy.isWriteAllowed(`${workspace}/protected/lock.json`, [workspace], policy, home)).toBe(false)
    expect(SandboxPolicy.isWriteAllowed(`${workspace}/.env`, [workspace], policy, home)).toBe(false)
    expect(SandboxPolicy.isWriteAllowed("/tmp/allowed-out/file.txt", [workspace], policy, home)).toBe(true)
    expect(SandboxPolicy.isWriteAllowed("/tmp/outside/file.txt", [workspace], policy, home)).toBe(false)

    const scrubbed = SandboxPolicy.scrubEnvironment(
      {
        PATH: "/usr/bin",
        OPENAI_API_KEY: "sk-synthetic-secret",
        AWS_SECRET_ACCESS_KEY: "aws-synthetic-secret",
        SAFE_APP_ENV: "ok",
      },
      policy,
    )
    expect(scrubbed.PATH).toBe("/usr/bin")
    expect(scrubbed.SAFE_APP_ENV).toBe("ok")
    expect(scrubbed.OPENAI_API_KEY).toBeUndefined()
    expect(scrubbed.AWS_SECRET_ACCESS_KEY).toBeUndefined()

    const warnings = SandboxPolicy.linuxGlobWarnings(policy, home)
    expect(warnings.some((item) => item.pattern === "/**/*.pem")).toBe(true)
  })
})

describe("Sandbox Fail-Closed degradation and governed channels", () => {
  it.live(
    "fails closed when bwrap is missing or platform is unsupported, and requires explicit ask for sandbox.bypass",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const home = path.join(tmp.path, "home")
        const work = path.join(tmp.path, "work")
        yield* Effect.promise(() =>
          Promise.all([fs.mkdir(home, { recursive: true }), fs.mkdir(work, { recursive: true })]),
        )

        const missingBwrapLayer = AppNodeBuilder.build(Sandbox.node, [
          Global.node.replace(fakeGlobal(home)),
          Location.node.replace(
            Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(work) }))),
          ),
          Config.node.replace(
            Config.testLayer([
              doc({ mode: "workspace-write", bwrapPath: "/nonexistent/bwrap", allowHostFallback: false }, "global"),
            ]),
          ),
        ])

        const exitMissing = yield* Effect.gen(function* () {
          const sandbox = yield* Sandbox.Service
          return yield* sandbox.prepareProcess({
            executionID: "sh_missing_bwrap",
            command: "/bin/sh",
            args: ["-c", "echo hi"],
            cwd: work,
            env: {},
          })
        }).pipe(Effect.provide(missingBwrapLayer), Effect.exit)

        expect(Exit.isFailure(exitMissing)).toBe(true)

        // Pure platform detection reports Windows unsupported in Phase 1a.
        const winBackend = SandboxOS.detectBackend(
          SandboxPolicy.resolve([doc({ mode: "workspace-write" }, "global")]),
          "win32",
        )
        expect(winBackend.available).toBe(false)

        // Unavailable backend with allowHostFallback=true still fails closed when no responder is present,
        // and passes requireExplicitAsk=true when permission is present.
        const asks: Permission.AssertInput[] = []
        const fallbackLayer = AppNodeBuilder.build(Sandbox.node, [
          Global.node.replace(fakeGlobal(home)),
          Location.node.replace(
            Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(work) }))),
          ),
          Config.node.replace(
            Config.testLayer([
              doc({ mode: "workspace-write", bwrapPath: "/nonexistent/bwrap", allowHostFallback: true }, "global"),
            ]),
          ),
        ])

        const noResponderExit = yield* Effect.gen(function* () {
          const sandbox = yield* Sandbox.Service
          return yield* sandbox.prepareProcess({
            executionID: "sh_fallback_no_responder",
            command: "/bin/sh",
            args: ["-c", "echo hi"],
            cwd: work,
            env: {},
          })
        }).pipe(Effect.provide(fallbackLayer), Effect.exit)
        expect(Exit.isFailure(noResponderExit)).toBe(true)

        const perm = yield* Effect.provide(
          Permission.Service,
          permissionLayer({
            assert: (input) => Effect.sync(() => asks.push(input)),
          }),
        )
        const prepared = yield* Effect.gen(function* () {
          const sandbox = yield* Sandbox.Service
          return yield* sandbox.prepareProcess({
            executionID: "sh_fallback_explicit_bypass",
            command: "/bin/sh",
            args: ["-c", "echo hi"],
            cwd: work,
            env: {},
            context: { sessionID: Session.ID.make("ses_sbx_bypass"), permission: perm },
          })
        }).pipe(Effect.provide(fallbackLayer))

        expect(prepared.sandboxed).toBe(false)
        expect(asks).toHaveLength(1)
        expect(asks[0]).toMatchObject({ action: "sandbox.bypass", requireExplicitAsk: true })

        // ManagedPolicy ceiling blocks even allowHostFallback=true.
        const managedLayer = AppNodeBuilder.build(Sandbox.node, [
          Global.node.replace(fakeGlobal(home)),
          Location.node.replace(
            Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(work) }))),
          ),
          Config.node.replace(
            Config.testLayer([
              doc({ mode: "workspace-write", bwrapPath: "/nonexistent/bwrap", allowHostFallback: true }, "global"),
            ]),
          ),
          ManagedPolicy.node.replace(
            Layer.succeed(
              ManagedPolicy.Service,
              ManagedPolicy.Service.of({
                changes: () => Stream.empty,
                current: () => ({
                  organization: "Acme",
                  statements: [],
                  sandbox: new ConfigSandbox.Info({
                    mode: "workspace-write",
                    bwrapPath: "/nonexistent/bwrap",
                    allowHostFallback: false,
                  }),
                }),
                set: () => Effect.void,
              }),
            ),
          ),
        ])
        const managedExit = yield* Effect.gen(function* () {
          const sandbox = yield* Sandbox.Service
          return yield* sandbox.prepareProcess({
            executionID: "sh_managed_fail_closed",
            command: "/bin/sh",
            args: ["-c", "echo hi"],
            cwd: work,
            env: {},
            context: { sessionID: Session.ID.make("ses_sbx_managed"), permission: perm },
          })
        }).pipe(Effect.provide(managedLayer), Effect.exit)
        expect(Exit.isFailure(managedExit)).toBe(true)
      }),
  )

  it.live("enforces denyRead and write boundaries across FileAccess, Ripgrep, and WebFetch using synthetic HOME", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const home = path.join(tmp.path, "synthetic-home")
      const work = path.join(tmp.path, "synthetic-home", "repo")
      const sshDir = path.join(home, ".ssh")
      yield* Effect.promise(() =>
        Promise.all([fs.mkdir(sshDir, { recursive: true }), fs.mkdir(work, { recursive: true })]),
      )
      yield* Effect.promise(() =>
        Promise.all([
          fs.writeFile(path.join(sshDir, "id_synthetic"), "SYNTHETIC_SSH_SECRET"),
          fs.writeFile(path.join(work, ".env"), "SECRET_TOKEN=SYNTHETIC_ENV_SECRET\n"),
          fs.writeFile(path.join(work, "visible.txt"), "SYNTHETIC_VISIBLE_NEEDLE\n"),
        ]),
      )

      let httpCalls = 0
      const fakeHttp = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((req) =>
          Effect.sync(() => {
            httpCalls++
            return HttpClientResponse.fromWeb(req, new Response("ok", { headers: { "content-type": "text/plain" } }))
          }),
        ),
      )
      const webFetchToolNode = makeLocationNode({
        name: "test/sandbox-webfetch",
        layer: Layer.effectDiscard(registerToolPlugin(WebFetchTool.Plugin)),
        deps: [Tool.node, Permission.node, Sandbox.node, LayerNodePlatform.httpClient],
      })

      const layer = AppNodeBuilder.build(
        LayerNode.group([FileAccess.node, Ripgrep.node, Tool.node, webFetchToolNode]),
        [
          Global.node.replace(fakeGlobal(home)),
          Location.node.replace(
            Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(work) }))),
          ),
          Permission.node.replace(permissionLayer({ assert: () => Effect.void })),
          Image.node.replace(imagePassthrough),
          LayerNodePlatform.httpClient.replace(fakeHttp),
          Config.node.replace(
            Config.testLayer([
              doc(
                {
                  mode: "off",
                  filesystem: {
                    denyRead: [...SandboxPolicy.DEFAULT_DENY_READ],
                    denyWrite: [path.join(tmp.path, "escape.txt")],
                  },
                  network: {
                    mode: "allowlist",
                    allowedDomains: ["allowed.example.test"],
                    deniedDomains: ["denied.example.test"],
                    strictAllowlist: true,
                  },
                },
                "global",
              ),
            ]),
          ),
        ],
      )

      yield* Effect.gen(function* () {
        const access = yield* FileAccess.Service
        const ripgrep = yield* Ripgrep.Service
        const tools = yield* Tool.Service
        const ctx = {
          sessionID: Session.ID.make("ses_sbx_channels"),
          ...toolIdentity,
          id: Tool.CallID.make("call-1"),
        }

        // FileAccess blocks synthetic ~/.ssh and workspace .env reads, and blocks external writes.
        const sshExit = yield* Effect.exit(access.authorizeRead(path.join(sshDir, "id_synthetic"), ctx))
        expect(Exit.isFailure(sshExit)).toBe(true)

        const envExit = yield* Effect.exit(access.authorizeRead(path.join(work, ".env"), ctx))
        expect(Exit.isFailure(envExit)).toBe(true)

        const okRead = yield* access.authorizeRead(path.join(work, "visible.txt"), ctx)
        expect(okRead.resource).toBe("visible.txt")

        const outsideTarget = yield* access.resolve({ path: path.join(tmp.path, "escape.txt"), kind: "file" })
        const writeExit = yield* Effect.exit(access.authorizeWrite([outsideTarget]))
        expect(Exit.isFailure(writeExit)).toBe(true)

        // Ripgrep excludes and filters .env so grep never returns denied secrets.
        const matches = yield* ripgrep.grep({ cwd: work, pattern: "SYNTHETIC_", limit: 20 })
        expect(matches.map((m) => m.entry.path)).toEqual([RelativePath.make("visible.txt")])

        // WebFetch blocks denied domain before issuing any HTTP request.
        const fetchResult = yield* executeTool(tools, {
          sessionID: Session.ID.make("ses_sbx_channels"),
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "call-fetch-denied",
            name: "webfetch",
            input: { url: "https://denied.example.test/secret" },
          },
        })
        expect(fetchResult.status).toBe("error")
        expect(httpCalls).toBe(0)
      }).pipe(Effect.provide(layer))
    }),
  )
})

describe("Per-execution UDS egress proxy, in-sandbox TCP bridge, and concurrent attribution", () => {
  it.live(
    "routes whitelisted traffic, blocks denied host with 0 upstream hits, isolates violations per executionID, and cleans up UDS on dispose",
    () =>
      Effect.gen(function* () {
        let allowedHits = 0
        let deniedHits = 0
        const allowedServer = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: () => {
                allowedHits++
                return new Response("UDS_PROXY_OK")
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        )
        const deniedServer = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: () => {
                deniedHits++
                return new Response("SHOULD_NOT_BE_REACHED")
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        )

        const policy = SandboxPolicy.resolve([
          doc(
            {
              mode: "workspace-write",
              network: {
                mode: "allowlist",
                allowedDomains: ["127.0.0.1"],
                deniedDomains: ["localhost"],
                strictAllowlist: true,
              },
            },
            "global",
          ),
        ])

        const proxyA = yield* Effect.promise(() =>
          SandboxProxy.start({
            executionID: "sh_exec_A",
            policy,
            transport: "unix",
            authorizeDomain: async () => ({ allowed: false, reason: "denied" }),
          }),
        )
        const proxyB = yield* Effect.promise(() =>
          SandboxProxy.start({
            executionID: "sh_exec_B",
            policy,
            transport: "unix",
            authorizeDomain: async () => ({ allowed: false, reason: "denied" }),
          }),
        )

        const runThroughBridge = (socketPath: string, targetUrl: string) => {
          const clientScript = [
            'const http = require("node:http");',
            "const proxy = new URL(process.env.HTTP_PROXY);",
            `const target = ${JSON.stringify(targetUrl)};`,
            'const req = http.request({ host: proxy.hostname, port: proxy.port, path: target, method: "GET", headers: { host: new URL(target).host } }, (res) => {',
            '  let body = ""; res.on("data", (c) => body += c); res.on("end", () => console.log(res.statusCode + ":" + body));',
            "}); req.end();",
          ].join(" ")
          return Effect.promise(async () => {
            const proc = Bun.spawn([process.execPath, "-e", SandboxProxy.IN_SANDBOX_BRIDGE_SCRIPT], {
              env: {
                ...process.env,
                OMNIXA_SANDBOX_PROXY_SOCK: socketPath,
                OMNIXA_SANDBOX_BRIDGE_CMD: JSON.stringify([process.execPath, "-e", clientScript]),
              },
              stdout: "pipe",
              stderr: "pipe",
            })
            const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
            return { stdout, exitCode }
          })
        }

        const [resA, resB] = yield* Effect.all(
          [
            runThroughBridge(proxyA.socketPath!, `http://127.0.0.1:${allowedServer.port}/ok`),
            runThroughBridge(proxyB.socketPath!, `http://localhost:${deniedServer.port}/secret`),
          ],
          { concurrency: 2 },
        )

        expect(resA.exitCode).toBe(0)
        expect(resA.stdout).toContain("200:UDS_PROXY_OK")
        expect(proxyA.violations()).toEqual([])

        expect(resB.exitCode).toBe(0)
        expect(resB.stdout).toContain("403:")
        expect(proxyB.violations()).toEqual([
          expect.objectContaining({
            executionID: "sh_exec_B",
            kind: "network",
            target: "localhost",
          }),
        ])
        expect(allowedHits).toBe(1)
        expect(deniedHits).toBe(0)

        const sockA = proxyA.socketPath!
        const sockB = proxyB.socketPath!
        yield* Effect.promise(() => Promise.all([proxyA.dispose(), proxyB.dispose()]))
        expect(yield* Effect.promise(() => Bun.file(sockA).exists())).toBe(false)
        expect(yield* Effect.promise(() => Bun.file(sockB).exists())).toBe(false)
      }),
  )
})

describe.if(hasWorkingBwrap)("Linux bwrap real kernel sandbox & UDS egress proxy", () => {
  it.live(
    "isolates synthetic credentials, enforces write boundaries, scrubs env, allows whitelisted proxy traffic, blocks direct bypass & denied host, and cleans up UDS",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const home = path.join(tmp.path, "synthetic-home")
        const work = path.join(tmp.path, "synthetic-home", "workspace")
        const outside = path.join(tmp.path, "outside")
        const sshDir = path.join(home, ".ssh")
        yield* Effect.promise(() =>
          Promise.all([
            fs.mkdir(sshDir, { recursive: true }),
            fs.mkdir(work, { recursive: true }),
            fs.mkdir(outside, { recursive: true }),
          ]),
        )
        const syntheticKeyPath = path.join(sshDir, "id_synthetic")
        yield* Effect.promise(() =>
          Promise.all([
            fs.writeFile(syntheticKeyPath, "TOP_SECRET_SYNTHETIC_KEY"),
            fs.writeFile(path.join(work, ".env"), "TOP_SECRET_ENV_VALUE"),
            fs.writeFile(path.join(work, "hello.txt"), "HELLO_WORKSPACE"),
          ]),
        )

        let allowedHits = 0
        let deniedHits = 0
        const allowedServer = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: () => {
                allowedHits++
                return new Response("PROXY_ALLOW_OK")
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        )
        const deniedServer = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: () => {
                deniedHits++
                return new Response("SHOULD_NEVER_REACH")
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        )

        const layer = AppNodeBuilder.build(Shell.node, [
          Global.node.replace(fakeGlobal(home)),
          Location.node.replace(
            Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(work) }))),
          ),
          Config.node.replace(
            Config.testLayer([
              doc(
                {
                  mode: "workspace-write",
                  network: {
                    mode: "allowlist",
                    allowedDomains: ["127.0.0.1"],
                    deniedDomains: ["localhost"],
                    strictAllowlist: true,
                  },
                  env: {
                    inherit: "filtered",
                    allowNames: ["OMNIXA_TEST_SAFE"],
                  },
                },
                "global",
              ),
            ]),
          ),
        ])

        yield* Effect.gen(function* () {
          const shell = yield* Shell.Service

          // 1. Filesystem read/write + env scrubbing inside real bwrap.
          const fsCmd = [
            `test ! -f ${JSON.stringify(syntheticKeyPath)} && echo SSH_MASKED || echo SSH_LEAKED`,
            `env_content=$(cat .env 2>/dev/null || true); [ -z "$env_content" ] && echo DOTENV_MASKED || echo DOTENV_LEAKED`,
            `cat hello.txt`,
            `echo ok > created.txt && cat created.txt`,
            `touch ${JSON.stringify(path.join(outside, "nope.txt"))} 2>/dev/null && echo OUTSIDE_WROTE || echo OUTSIDE_BLOCKED`,
            `[ -z "$OPENAI_API_KEY" ] && echo SECRET_ENV_SCRUBBED || echo SECRET_ENV_LEAKED`,
            `echo "SAFE=$OMNIXA_TEST_SAFE"`,
          ].join("; ")
          const fsInfo = yield* shell.create({ command: fsCmd, cwd: work }, (invocation) =>
            Effect.sync(() => {
              invocation.env.OPENAI_API_KEY = "sk-should-be-stripped"
              invocation.env.OMNIXA_TEST_SAFE = "kept_value"
            }),
          )
          const fsRes = yield* shell.result(fsInfo)
          const fsOut = fsRes.capture?.output ?? ""
          expect(fsOut).toContain("SSH_MASKED")
          expect(fsOut).toContain("DOTENV_MASKED")
          expect(fsOut).toContain("HELLO_WORKSPACE")
          expect(fsOut).toContain("OUTSIDE_BLOCKED")
          expect(fsOut).toContain("SECRET_ENV_SCRUBBED")
          expect(fsOut).toContain("SAFE=kept_value")

          // 2. Network: whitelisted domain succeeds via UDS proxy, denied domain gets 403 & 0 hits, direct bypass fails.
          const netScript = [
            'const http = require("node:http");',
            'const net = require("node:net");',
            `const allowedUrl = "http://127.0.0.1:${allowedServer.port}/ok";`,
            `const deniedUrl = "http://localhost:${deniedServer.port}/blocked";`,
            "const proxy = new URL(process.env.HTTP_PROXY);",
            "const viaProxy = (target) => new Promise((resolve, reject) => {",
            '  const req = http.request({ host: proxy.hostname, port: proxy.port, path: target, method: "GET", headers: { host: new URL(target).host } }, (res) => {',
            '    let body = ""; res.on("data", (c) => body += c); res.on("end", () => resolve({ status: res.statusCode, body }));',
            '  }); req.on("error", reject); req.end();',
            "});",
            `const direct = () => new Promise((resolve) => { const s = net.connect(${allowedServer.port}, "127.0.0.1"); s.on("connect", () => { s.destroy(); resolve("DIRECT_CONNECTED"); }); s.on("error", () => resolve("DIRECT_BLOCKED")); });`,
            "(async () => {",
            "  const a = await viaProxy(allowedUrl);",
            "  const d = await viaProxy(deniedUrl);",
            "  const dir = await direct();",
            "  console.log(JSON.stringify({ a, d, dir }));",
            "})();",
          ].join(" ")

          const netInfo = yield* shell.create({
            command: `${JSON.stringify(process.execPath)} -e ${JSON.stringify(netScript)}`,
            cwd: work,
          })
          const netRes = yield* shell.result(netInfo)
          const netOut = netRes.capture?.output ?? ""
          expect(netOut).toContain("PROXY_ALLOW_OK")
          expect(netOut).toContain('"status":403')
          expect(netOut).toContain("DIRECT_BLOCKED")
          expect(netOut).toContain("[sandbox violations]")
          expect(netOut).toContain(`execution=${netInfo.id}`)
          expect(allowedHits).toBe(1)
          expect(deniedHits).toBe(0)
        }).pipe(Effect.provide(layer))

        // Verify backend detection reports bwrap cleanly.
        const backend = SandboxOS.detectBackend(SandboxPolicy.resolve([doc({ mode: "workspace-write" }, "global")]))
        expect(backend.available).toBe(true)
      }),
  )
})

describe("Sandbox redirect, mask & runtime contract regressions", () => {
  it.live(
    "R02: WebFetch blocks HTTP 302 redirects from an allowed loopback server to a denied target with 0 hits",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const home = path.join(tmp.path, "home")
        const work = path.join(tmp.path, "work")
        yield* Effect.promise(() =>
          Promise.all([fs.mkdir(home, { recursive: true }), fs.mkdir(work, { recursive: true })]),
        )

        let deniedHits = 0
        const deniedServer = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: () => {
                deniedHits++
                return new Response("SECRET_DENIED_BODY", { headers: { "content-type": "text/plain" } })
              },
            }),
          ),
          (srv) => Effect.promise(() => srv.stop(true)),
        )
        const allowedServer = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: () =>
                new Response(null, {
                  status: 302,
                  headers: { location: `http://localhost:${deniedServer.port}/secret` },
                }),
            }),
          ),
          (srv) => Effect.promise(() => srv.stop(true)),
        )

        const webFetchToolNode = makeLocationNode({
          name: "test/webfetch-redirect",
          layer: Layer.effectDiscard(registerToolPlugin(WebFetchTool.Plugin)),
          deps: [Tool.node, Permission.node, Sandbox.node, LayerNodePlatform.httpClient],
        })
        const layer = AppNodeBuilder.build(LayerNode.group([Tool.node, webFetchToolNode]), [
          Global.node.replace(fakeGlobal(home)),
          Location.node.replace(
            Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(work) }))),
          ),
          Permission.node.replace(permissionLayer({ assert: () => Effect.void })),
          Image.node.replace(imagePassthrough),
          Config.node.replace(
            Config.testLayer([
              doc(
                {
                  mode: "off",
                  network: {
                    mode: "allowlist",
                    allowedDomains: ["127.0.0.1"],
                    deniedDomains: ["localhost"],
                    strictAllowlist: true,
                  },
                },
                "global",
              ),
            ]),
          ),
        ])

        yield* Effect.gen(function* () {
          const tools = yield* Tool.Service
          const webfetch = (yield* tools.list()).find((t) => t.name === "webfetch")
          if (!webfetch) throw new Error("Expected webfetch tool")
          const exit = yield* webfetch
            .execute(
              { url: `http://127.0.0.1:${allowedServer.port}/redirect`, format: "text" },
              {
                sessionID: Session.ID.make("ses_wf_redirect"),
                ...toolIdentity,
                id: Tool.CallID.make("call_wf_1"),
                progress: () => Effect.void,
              },
            )
            .pipe(Effect.exit)
          expect(Exit.isFailure(exit)).toBe(true)
          expect(deniedHits).toBe(0)
        }).pipe(Effect.provide(layer))
      }),
  )

  it.live("F05: WebFetch cancels and aborts intermediate 302 response streams before fetching the final hop", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const home = path.join(tmp.path, "home-f05")
      const work = path.join(tmp.path, "work-f05")
      yield* Effect.promise(() =>
        Promise.all([fs.mkdir(home, { recursive: true }), fs.mkdir(work, { recursive: true })]),
      )

      let firstAborted = false
      let firstCancelled = false
      let firstRedirectMode: string | undefined
      let firstReleasedBeforeSecondHop = false
      let callIndex = 0

      const controlledFetch: typeof globalThis.fetch = Object.assign(
        async (_input: string | URL | Request, init?: RequestInit) => {
          const hop = callIndex++
          if (hop === 0) {
            firstRedirectMode = init?.redirect
            init?.signal?.addEventListener("abort", () => {
              firstAborted = true
            })
            const body = new ReadableStream<Uint8Array>({
              start() {
                // Keep stream open until explicitly cancelled by redirect release.
              },
              cancel() {
                firstCancelled = true
              },
            })
            return new Response(body, {
              status: 302,
              headers: { location: "http://allowed.example.test/final" },
            })
          }
          firstReleasedBeforeSecondHop = firstAborted && firstCancelled
          return new Response("FINAL_OK_BODY", {
            status: 200,
            headers: { "content-type": "text/plain" },
          })
        },
        { preconnect: globalThis.fetch.preconnect },
      )

      const webFetchToolNode = makeLocationNode({
        name: "test/webfetch-f05",
        layer: Layer.effectDiscard(registerToolPlugin(WebFetchTool.Plugin)),
        deps: [Tool.node, Permission.node, Sandbox.node, LayerNodePlatform.httpClient],
      })
      const layer = AppNodeBuilder.build(LayerNode.group([Tool.node, webFetchToolNode]), [
        Global.node.replace(fakeGlobal(home)),
        Location.node.replace(
          Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(work) }))),
        ),
        Permission.node.replace(permissionLayer({ assert: () => Effect.void })),
        Image.node.replace(imagePassthrough),
        LayerNodePlatform.httpClient.replace(FetchHttpClient.layer),
        Config.node.replace(
          Config.testLayer([
            doc(
              {
                mode: "off",
                network: {
                  mode: "allowlist",
                  allowedDomains: ["allowed.example.test"],
                  deniedDomains: [],
                  strictAllowlist: true,
                },
              },
              "global",
            ),
          ]),
        ),
      ])

      yield* Effect.gen(function* () {
        const tools = yield* Tool.Service
        const webfetch = (yield* tools.list()).find((t) => t.name === "webfetch")
        if (!webfetch) throw new Error("Expected webfetch tool")
        const res = yield* webfetch.execute(
          { url: "http://allowed.example.test/start", format: "text" },
          {
            sessionID: Session.ID.make("ses_wf_f05"),
            ...toolIdentity,
            id: Tool.CallID.make("call_wf_f05"),
            progress: () => Effect.void,
          },
        )
        expect(res.content).toContain("FINAL_OK_BODY")
        expect(firstRedirectMode).toBe("manual")
        expect(firstCancelled).toBe(true)
        expect(firstAborted).toBe(true)
        expect(firstReleasedBeforeSecondHop).toBe(true)
      }).pipe(Effect.provide(layer), Effect.provideService(FetchHttpClient.Fetch, controlledFetch))
    }),
  )

  it.live("R03 & R15: bwrap wrapper masks deep and .git denyRead files and mounts non-$HOME runtime executables", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const isolatedHome = path.join(tmp.path, "isolated-home")
      const work = path.join(tmp.path, "workspace")
      const deepFile = path.join(work, "a", "b", "c", "d", "e", "private.txt")
      const gitEnv = path.join(work, ".git", "secret.env")
      yield* Effect.promise(() =>
        Promise.all([
          fs.mkdir(isolatedHome, { recursive: true }),
          fs.mkdir(path.dirname(deepFile), { recursive: true }),
          fs.mkdir(path.dirname(gitEnv), { recursive: true }),
        ]),
      )
      yield* Effect.promise(() =>
        Promise.all([fs.writeFile(deepFile, "DEEP_FIXTURE"), fs.writeFile(gitEnv, "GIT_ENV_SECRET")]),
      )

      const policy = SandboxPolicy.resolve([
        doc(
          {
            mode: "workspace-write",
            filesystem: {
              denyRead: ["**/private.txt", "**/*.env"],
            },
          },
          "global",
        ),
      ])

      const wrapped = SandboxOS.wrapCommand({
        backend: { available: true, kind: "bwrap", binary: "/usr/bin/bwrap" },
        policy,
        command: "/bin/sh",
        args: ["-c", "echo ok"],
        cwd: work,
        env: {},
        workspaceRoots: [work],
        home: isolatedHome,
        proxySocketPath: path.join(tmp.path, "proxy.sock"),
      })

      // R03: Deep path (depth > 4) and .git file are both explicitly masked with /dev/null.
      const realDeep = yield* Effect.promise(() => fs.realpath(deepFile))
      const realGitEnv = yield* Effect.promise(() => fs.realpath(gitEnv))
      const hasNullBind = (target: string) =>
        wrapped.args.some(
          (arg, i) => arg === "--ro-bind" && wrapped.args[i + 1] === "/dev/null" && wrapped.args[i + 2] === target,
        )
      expect(hasNullBind(realDeep)).toBe(true)
      expect(hasNullBind(realGitEnv)).toBe(true)

      // R15: Runtime executable outside isolatedHome & standard system dirs is explicitly read-only bound.
      const realExec = yield* Effect.promise(() => fs.realpath(process.execPath))
      const underSystem = ["/usr", "/lib", "/lib64", "/lib32", "/bin", "/sbin", "/etc", "/opt"].some(
        (prefix) => realExec === prefix || realExec.startsWith(`${prefix}/`),
      )
      if (!underSystem) {
        const hasExecBind = wrapped.args.some(
          (arg, i) => arg === "--ro-bind" && wrapped.args[i + 1] === realExec && wrapped.args[i + 2] === realExec,
        )
        expect(hasExecBind).toBe(true)
      }
    }),
  )
})
