import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect } from "bun:test"
import { binaryPath } from "@opencode-ai/pty"
import { SessionID } from "@omnixa/schema/session-id"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Bus } from "@omnixa/core/bus"
import { PersistentPty } from "@omnixa/core/persistent-pty"
import { PersistentPtyRunner } from "@omnixa/core/persistent-pty/runner"
import { Sandbox } from "@omnixa/core/sandbox/index"
import { SandboxPolicy } from "@omnixa/core/sandbox/policy"
import { ShellTool } from "@omnixa/core/tool/plugin/shell"
import { Tool } from "@omnixa/core/tool"
import { Config } from "@omnixa/core/config"
import { Watcher } from "@omnixa/core/filesystem/watcher"
import { Environment } from "@omnixa/core/environment/index"
import { FileAccess } from "@omnixa/core/file-access"
import { Job } from "@omnixa/core/job"
import { Location } from "@omnixa/core/location"
import { Permission } from "@omnixa/core/permission"
import { Session } from "@omnixa/core/session"
import { Shell } from "@omnixa/core/shell"
import { ShellSelect } from "@omnixa/core/shell/select"
import { Workspace } from "@omnixa/core/workspace"
import { WorkspaceDriver } from "@omnixa/core/workspace/driver"
import { makeMemoryDriver } from "@omnixa/core/environment/index"
import { AbsolutePath } from "@omnixa/core/schema"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Global } from "@omnixa/util/global"
import { Effect, Layer } from "effect"
import { it } from "./lib/effect"
import { location } from "./fixture/location"
import { registerToolPlugin, toolIdentity } from "./lib/tool"
import { permissionLayer } from "./lib/permission"

const binary = process.platform === "win32" ? undefined : (process.env.OMNIXA_PTY_BIN ?? binaryPath)
const livePty = binary !== undefined && existsSync(binary) ? it.live : it.live.skip

const makeFixture = () =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), "omnixa-p4-pty-"))
      const ptyRoot = path.join(root, "pty")
      const workdir = path.join(root, "work")
      await fs.mkdir(workdir, { recursive: true })
      return { root, ptyRoot, workdir }
    }),
    (fixture) => Effect.promise(() => fs.rm(fixture.root, { recursive: true, force: true })),
  )

const withPersistentPty = <A, E>(ptyRoot: string, effect: (pty: PersistentPty.Interface) => Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const pty = yield* PersistentPty.Service
    return yield* effect(pty).pipe(Effect.ensuring(pty.shutdown().pipe(Effect.ignore)))
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([Bus.node, Global.node, PersistentPty.configured({ root: ptyRoot })])),
    ),
  )

describe("Phase 4a PersistentPty sandbox integration & deterministic runner", () => {
  livePty(
    "preserves shell state across commands, reports exact exit codes, injects stdin, and cleans up on closeSession",
    () =>
      Effect.gen(function* () {
        const fixture = yield* makeFixture()
        yield* withPersistentPty(fixture.ptyRoot, (pty) =>
          Effect.gen(function* () {
            const runner = PersistentPtyRunner.create(pty)
            const sessionID = SessionID.make("ses_p4_state")

            const first = yield* runner.run({
              sessionID,
              command: 'export OMNIXA_P4_TOKEN="kept-42"; mkdir -p nested && cd nested && pwd',
              cwd: fixture.workdir,
              env: {},
              shell: "/bin/sh",
              timeoutMs: 10_000,
            })
            expect(first.timeout).toBe(false)
            expect(first.exitCode).toBe(0)
            expect(first.output.trim()).toBe(path.join(fixture.workdir, "nested"))

            // Second command reuses the exact same PTY, preserving exported env & working directory.
            const second = yield* runner.run({
              sessionID,
              command: 'printf "%s|%s\\n" "$OMNIXA_P4_TOKEN" "$PWD"',
              cwd: fixture.workdir,
              env: {},
              shell: "/bin/sh",
              timeoutMs: 10_000,
            })
            expect(second.ptyID).toBe(first.ptyID)
            expect(second.exitCode).toBe(0)
            expect(second.output.trim()).toBe(`kept-42|${path.join(fixture.workdir, "nested")}`)

            // Non-zero exit codes propagate accurately without exiting the shell.
            const failing = yield* runner.run({
              sessionID,
              command: "(exit 7)",
              cwd: fixture.workdir,
              env: {},
              shell: "/bin/sh",
              timeoutMs: 10_000,
            })
            expect(failing.ptyID).toBe(first.ptyID)
            expect(failing.exitCode).toBe(7)

            // Interactive stdin injection preserves exact bytes: empty "", no-newline "abc", and >4096-byte long line.
            const withStdin = yield* runner.run({
              sessionID,
              command: 'IFS= read -r line && printf "got:%s\\n" "$line"',
              cwd: fixture.workdir,
              env: {},
              shell: "/bin/sh",
              stdin: "hello-p4-stdin\n",
              timeoutMs: 10_000,
            })
            expect(withStdin.exitCode).toBe(0)
            expect(withStdin.output.trim()).toBe("got:hello-p4-stdin")

            const emptyBytes = yield* runner.run({
              sessionID,
              command: "wc -c",
              cwd: fixture.workdir,
              env: {},
              shell: "/bin/sh",
              stdin: "",
              timeoutMs: 10_000,
            })
            expect(emptyBytes.exitCode).toBe(0)
            expect(emptyBytes.output.trim()).toBe("0")

            const noNewlineBytes = yield* runner.run({
              sessionID,
              command: "wc -c",
              cwd: fixture.workdir,
              env: {},
              shell: "/bin/sh",
              stdin: "abc",
              timeoutMs: 10_000,
            })
            expect(noNewlineBytes.exitCode).toBe(0)
            expect(noNewlineBytes.output.trim()).toBe("3")

            const longLineBytes = yield* runner.run({
              sessionID,
              command: "wc -c",
              cwd: fixture.workdir,
              env: {},
              shell: "/bin/sh",
              stdin: "a".repeat(5_000),
              timeoutMs: 10_000,
            })
            expect(longLineBytes.exitCode).toBe(0)
            expect(longLineBytes.output.trim()).toBe("5000")

            yield* runner.closeSession(sessionID)
            expect(yield* pty.list(sessionID)).toEqual([])
          }),
        )
      }),
    20_000,
  )

  livePty(
    "R04: clears inherited daemon parent environment variables via env -i when sandbox prepares a clean env",
    () =>
      Effect.gen(function* () {
        const fixture = yield* makeFixture()
        const parentKey = "OMNIXA_REVIEW_PARENT"
        process.env[parentKey] = "parent-fixture"
        try {
          yield* withPersistentPty(fixture.ptyRoot, (pty) =>
            Effect.gen(function* () {
              const sessionID = SessionID.make("ses_p4_parent_env")
              const cleanSandbox: Sandbox.Interface = {
                policy: () => Effect.succeed(SandboxPolicy.resolve([], undefined)),
                workspaceRoots: () => [fixture.workdir],
                home: () => fixture.root,
                assertRead: () => Effect.void,
                assertWrite: () => Effect.void,
                assertNetwork: () => Effect.void,
                prepareProcess: (input) =>
                  Effect.succeed({
                    executionID: input.executionID,
                    sandboxed: true,
                    command: input.command,
                    args: input.args,
                    // Explicitly omit OMNIXA_REVIEW_PARENT (empty prepared env except PATH for /bin/sh tools).
                    env: { PATH: "/usr/bin:/bin" },
                    warnings: [],
                    violations: () => [],
                    dispose: () => Effect.void,
                  }),
              }
              const runner = PersistentPtyRunner.create(pty)
              const out = yield* runner.run({
                sessionID,
                command: `printf 'val=%s\\n' "\${${parentKey}:-ABSENT}"`,
                cwd: fixture.workdir,
                env: {},
                shell: "/bin/sh",
                timeoutMs: 10_000,
                sandbox: cleanSandbox,
              })
              expect(out.exitCode).toBe(0)
              expect(out.output.trim()).toBe("val=ABSENT")
              yield* runner.closeSession(sessionID)
            }),
          )
        } finally {
          delete process.env[parentKey]
        }
      }),
    20_000,
  )

  livePty(
    "fails closed when sandbox is unavailable, scrubs env when sandboxed, and disposes sandbox handle on remove",
    () =>
      Effect.gen(function* () {
        const fixture = yield* makeFixture()
        yield* withPersistentPty(fixture.ptyRoot, (pty) =>
          Effect.gen(function* () {
            const sessionID = SessionID.make("ses_p4_sandbox")

            // 1. Fail-closed when Sandbox.prepareProcess rejects with UnavailableError.
            const failingSandbox: Sandbox.Interface = {
              policy: () => Effect.succeed(SandboxPolicy.resolve([], undefined)),
              workspaceRoots: () => [fixture.workdir],
              home: () => fixture.root,
              assertRead: () => Effect.void,
              assertWrite: () => Effect.void,
              assertNetwork: () => Effect.void,
              prepareProcess: () =>
                Effect.fail(
                  new Sandbox.UnavailableError({
                    reason: "bwrap binary missing",
                    managedLocked: true,
                  }),
                ),
            }

            const failed = yield* pty
              .create(sessionID, {
                command: "/bin/sh",
                args: [],
                cwd: fixture.workdir,
                title: "should-fail-closed",
                env: {},
                sandbox: { service: failingSandbox },
              })
              .pipe(Effect.flip)
            expect(failed._tag).toBe("PersistentPty.UnavailableError")
            expect(failed.message).toContain("bwrap binary missing")
            expect(yield* pty.list(sessionID)).toEqual([])

            // 2. When sandbox succeeds, PersistentPty uses prepared command/env (scrubbing secrets)
            //    and runs prepared.dispose() when the terminal is removed.
            let disposeCount = 0
            let seenExecutionID = ""
            const scrubbingSandbox: Sandbox.Interface = {
              policy: () => Effect.succeed(SandboxPolicy.resolve([], undefined)),
              workspaceRoots: () => [fixture.workdir],
              home: () => fixture.root,
              assertRead: () => Effect.void,
              assertWrite: () => Effect.void,
              assertNetwork: () => Effect.void,
              prepareProcess: (input) => {
                seenExecutionID = input.executionID
                const cleanEnv = Object.fromEntries(
                  Object.entries(input.env)
                    .filter(([key, value]) => value !== undefined && !/SECRET|TOKEN/i.test(key))
                    .map(([key, value]) => [key, value ?? ""]),
                )
                return Effect.succeed({
                  executionID: input.executionID,
                  sandboxed: true,
                  command: input.command,
                  args: input.args,
                  env: { ...cleanEnv, OMNIXA_SANDBOX_ACTIVE: "1" },
                  warnings: [],
                  violations: () => [],
                  dispose: () =>
                    Effect.sync(() => {
                      disposeCount++
                    }),
                })
              },
            }

            const runner = PersistentPtyRunner.create(pty)
            const out = yield* runner.run({
              sessionID,
              command: 'printf "%s|%s\\n" "${OMNIXA_SANDBOX_ACTIVE:-no}" "${AWS_SECRET_ACCESS_KEY:-scrubbed}"',
              cwd: fixture.workdir,
              env: { AWS_SECRET_ACCESS_KEY: "top-secret-key" },
              shell: "/bin/sh",
              timeoutMs: 10_000,
              sandbox: scrubbingSandbox,
            })
            expect(seenExecutionID.startsWith("pty_")).toBe(true)
            expect(out.output.trim()).toBe("1|scrubbed")
            expect(disposeCount).toBe(0)

            yield* runner.closeSession(sessionID)
            expect(disposeCount).toBe(1)
            expect(yield* pty.list(sessionID)).toEqual([])
          }),
        )
      }),
    20_000,
  )

  livePty(
    "cleans up timed-out terminal without orphan PTYs and does not replay on mid-command exit",
    () =>
      Effect.gen(function* () {
        const fixture = yield* makeFixture()
        yield* withPersistentPty(fixture.ptyRoot, (pty) =>
          Effect.gen(function* () {
            const runner = PersistentPtyRunner.create(pty)

            // 1. Timeout interrupts and removes the terminal cleanly AND leaves zero stdin temp files (F04).
            const beforeTmp = new Set(
              (yield* Effect.promise(() => fs.readdir("/tmp"))).filter((name) => name.startsWith("omnixa-pty-in-")),
            )
            const sessionTimeout = SessionID.make("ses_p4_timeout")
            const timedOut = yield* runner.run({
              sessionID: sessionTimeout,
              command: "sleep 30",
              cwd: fixture.workdir,
              env: {},
              shell: "/bin/sh",
              stdin: "stdin-that-must-be-cleaned-on-timeout\n",
              timeoutMs: 300,
            })
            expect(timedOut.timeout).toBe(true)
            expect(yield* pty.list(sessionTimeout)).toEqual([])
            const afterTmp = (yield* Effect.promise(() => fs.readdir("/tmp"))).filter(
              (name) => name.startsWith("omnixa-pty-in-") && !beforeTmp.has(name),
            )
            expect(afterTmp).toEqual([])

            // 2. Shell terminating mid-command fails cleanly and NEVER replays the command.
            const sessionDrop = SessionID.make("ses_p4_drop")
            const marker = path.join(fixture.workdir, "once.log")
            const error = yield* runner
              .run({
                sessionID: sessionDrop,
                command: `printf "hit\\n" >> "${marker}"; exec true`,
                cwd: fixture.workdir,
                env: {},
                shell: "/bin/sh",
                timeoutMs: 5_000,
              })
              .pipe(Effect.flip)
            expect(error.message).toContain("NOT replayed")
            const hits = (yield* Effect.promise(() => fs.readFile(marker, "utf8"))).trim().split("\n").filter(Boolean)
            expect(hits).toEqual(["hit"])
          }),
        )
      }),
    20_000,
  )

  it.live(
    "R05: rejects ShellTool persistent:true on a workspace-bound Location without touching host PersistentPty",
    () =>
      Effect.gen(function* () {
        const fixture = yield* makeFixture()
        const workspaceID = Workspace.ID.make("wrk_container_placement_test")
        let hostPtyCreateCalls = 0

        const stubPty = Layer.succeed(
          PersistentPty.Service,
          PersistentPty.Service.of({
            list: () => Effect.succeed([]),
            get: (id) => Effect.fail(new PersistentPty.NotFoundError({ ptyID: id })),
            create: () => {
              hostPtyCreateCalls++
              return Effect.fail(new PersistentPty.UnavailableError({ message: "must not be called" }))
            },
            write: () => Effect.void,
            resize: () => Effect.void,
            control: () => Effect.void,
            input: () => Effect.void,
            snapshot: (id) => Effect.fail(new PersistentPty.NotFoundError({ ptyID: id })),
            read: () => Effect.succeed(null),
            remove: () => Effect.void,
            shutdown: () => Effect.void,
            handoff: () => Effect.succeed(null),
            attach: (id) => Effect.fail(new PersistentPty.NotFoundError({ ptyID: id })),
          }),
        )

        const memoryDriver = makeMemoryDriver()
        const fakeWorkspaceDriver = WorkspaceDriver.make({
          create: () => Effect.succeed({ binding: { id: "mem" } }),
          connect: () => Effect.succeed(memoryDriver),
          suspendForIdle: () => Effect.void,
          destroy: () => Effect.void,
        })

        const shellToolNode = makeLocationNode({
          name: "test/p4-r05-shell",
          layer: Layer.effectDiscard(registerToolPlugin(ShellTool.Plugin)),
          deps: [
            Config.node,
            Environment.node,
            FileAccess.node,
            Location.node,
            Permission.node,
            PersistentPty.node,
            Sandbox.node,
            Session.node,
            Job.node,
            Shell.node,
            ShellSelect.node,
            Tool.node,
          ],
        })

        const layer = AppNodeBuilder.build(LayerNode.group([Tool.node, Workspace.node, shellToolNode]), [
          Watcher.node.replace(Watcher.configured({ enabled: false })),
          PersistentPty.node.replace(stubPty),
          Permission.node.replace(permissionLayer({ assert: () => Effect.void })),
          WorkspaceDriver.node.replace(WorkspaceDriver.registryNode({ fake: fakeWorkspaceDriver })),
          Location.node.replace(
            Layer.succeed(
              Location.Service,
              Location.Service.of(
                location({
                  directory: AbsolutePath.make(fixture.workdir),
                  workspaceID,
                }),
              ),
            ),
          ),
        ])

        yield* Effect.gen(function* () {
          const workspace = yield* Workspace.Service
          yield* workspace.create({ id: workspaceID, provider: "fake" })
          const tools = yield* Tool.Service
          const shellTool = (yield* tools.list()).find((t) => t.name === "shell")
          if (!shellTool) throw new Error("Expected shell tool")

          const failure = yield* shellTool
            .execute(
              { command: "pwd", persistent: true },
              {
                sessionID: SessionID.make("ses_p4_r05"),
                ...toolIdentity,
                id: Tool.CallID.make("call_r05"),
                progress: () => Effect.void,
              },
            )
            .pipe(Effect.flip)
          const reason =
            failure.error instanceof Error ? failure.error.message : String(failure.error ?? failure.message)
          expect(reason).toContain("not supported for workspace placement")
          expect(hostPtyCreateCalls).toBe(0)
        }).pipe(Effect.provide(layer))
      }),
  )
})
