import { spawnSync } from "node:child_process"
import { describe, expect } from "bun:test"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Database } from "@omnixa/core/database/database"
import { makeFiles } from "@omnixa/core/environment/index"
import { Workspace } from "@omnixa/core/workspace"
import { ContainerWorkspaceDriver } from "@omnixa/core/workspace/container"
import { WorkspaceDriver } from "@omnixa/core/workspace/driver"
import { CrossSpawnSpawner } from "@omnixa/util/cross-spawn-spawner"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { collectStream } from "@omnixa/util/process"
import { Effect } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { environmentConformance } from "./lib/environment-conformance"
import { it } from "./lib/effect"

const CONTAINER_IMAGE = "node:24-bookworm-slim"

function hasDockerImage(image: string) {
  if (process.platform !== "linux") return false
  const res = spawnSync("docker", ["image", "inspect", image], { stdio: "ignore" })
  return res.status === 0
}

const dockerAvailable = hasDockerImage(CONTAINER_IMAGE)
const liveDocker = dockerAvailable ? it.live : it.live.skip

describe("Phase 4b ContainerWorkspaceDriver lifecycle & Workspace.Service integration", () => {
  liveDocker(
    "satisfies idempotent create, connect with Environment files/spawner, suspendForIdle wake, and binding=null destroy",
    () =>
      Effect.gen(function* () {
        const hostSpawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const driver = ContainerWorkspaceDriver.make({
          spawner: hostSpawner,
          image: CONTAINER_IMAGE,
          workdir: "/workspace",
          network: "none",
          namePrefix: "omnixa-test-ws",
        })

        const workspaceID = Workspace.ID.create()
        try {
          // 1. Idempotent create adopts the same container on repeated calls.
          const first = yield* driver.create({ workspaceID })
          const second = yield* driver.create({ workspaceID })
          expect(second.binding.containerID).toBe(first.binding.containerID)
          expect(second.binding.containerName).toBe(first.binding.containerName)

          // 2. connect returns an EnvironmentDriver whose files & spawner operate inside the container.
          let currentBinding = first.binding
          const saveBinding = (next: WorkspaceDriver.Binding) =>
            Effect.sync(() => {
              currentBinding = next
            })

          yield* Effect.scoped(
            Effect.gen(function* () {
              const envDriver = yield* driver.connect({ workspaceID, binding: currentBinding, saveBinding })
              const files = makeFiles(envDriver)
              yield* files.write("/workspace/note.txt", new TextEncoder().encode("inside-container"))
              const readBack = yield* files.read("/workspace/note.txt")
              expect(new TextDecoder().decode(readBack.bytes)).toBe("inside-container")

              const proc = yield* envDriver.spawner.spawn(ChildProcess.make("sh", ["-c", "cat /workspace/note.txt"]))
              const [stdout, code] = yield* Effect.all([collectStream(proc.stdout, 1024), proc.exitCode], {
                concurrency: "unbounded",
              })
              expect(Number(code)).toBe(0)
              expect(new TextDecoder().decode(stdout.buffer)).toBe("inside-container")
            }),
          )

          // 3. suspendForIdle stops container while preserving filesystem; next connect wakes it automatically.
          yield* driver.suspendForIdle({ workspaceID, binding: currentBinding, saveBinding })
          expect(currentBinding.suspended).toBe(true)

          yield* Effect.scoped(
            Effect.gen(function* () {
              const envDriver = yield* driver.connect({ workspaceID, binding: currentBinding, saveBinding })
              expect(currentBinding.suspended).toBe(false)
              const files = makeFiles(envDriver)
              const readBack = yield* files.read("/workspace/note.txt")
              expect(new TextDecoder().decode(readBack.bytes)).toBe("inside-container")
            }),
          )

          // 4. destroy works with binding=null (crashed mid-create recovery) and is idempotent on repeat.
          yield* driver.destroy({ workspaceID, binding: null })
          yield* driver.destroy({ workspaceID, binding: null })
          const inspectAfter = spawnSync("docker", ["inspect", String(first.binding.containerName)], {
            stdio: "ignore",
          })
          expect(inspectAfter.status).not.toBe(0)
        } finally {
          yield* driver.destroy({ workspaceID, binding: null }).pipe(Effect.ignore)
        }
      }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node))),
    30_000,
  )

  liveDocker(
    "integrates with Workspace.Service registry without touching Session or Tool layers",
    () =>
      Effect.gen(function* () {
        const hostSpawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const driver = ContainerWorkspaceDriver.make({
          spawner: hostSpawner,
          image: CONTAINER_IMAGE,
          workdir: "/workspace",
          network: "none",
          namePrefix: "omnixa-test-svc",
        })

        yield* Effect.gen(function* () {
          const workspace = yield* Workspace.Service
          const workspaceID = yield* workspace.create({ provider: "docker" })
          try {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const envDriver = yield* workspace.connect(workspaceID)
                const files = makeFiles(envDriver)
                yield* files.write("/workspace/via-service.txt", new TextEncoder().encode("ok"))
                const readBack = yield* files.read("/workspace/via-service.txt")
                expect(new TextDecoder().decode(readBack.bytes)).toBe("ok")
              }),
            )
            expect(yield* workspace.destroy(workspaceID)).toEqual({ destroyed: true })
          } finally {
            yield* driver.destroy({ workspaceID, binding: null }).pipe(Effect.ignore)
          }
        }).pipe(
          Effect.provide(
            AppNodeBuilder.build(LayerNode.group([Database.node, Workspace.node]), [
              WorkspaceDriver.node.replace(WorkspaceDriver.registryNode({ docker: driver })),
            ]),
          ),
        )
      }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node))),
    30_000,
  )

  liveDocker(
    "R06 & R10: terminates in-container processes on Scope close and handle.kill, and prevents Workspace ID name collisions",
    () =>
      Effect.gen(function* () {
        const hostSpawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const driver = ContainerWorkspaceDriver.make({
          spawner: hostSpawner,
          image: CONTAINER_IMAGE,
          workdir: "/workspace",
          network: "none",
          namePrefix: "omnixa-test-r06",
        })

        // R10: Distinct valid Workspace IDs that share sanitized characters must map to distinct containers.
        const idSlash = Workspace.ID.make(`wrk_review_${crypto.randomUUID().slice(0, 6)}/a`)
        const idUnder = Workspace.ID.make(idSlash.replace("/", "_"))
        try {
          const b1 = yield* driver.create({ workspaceID: idSlash })
          const b2 = yield* driver.create({ workspaceID: idUnder })
          expect(b1.binding.containerName).not.toBe(b2.binding.containerName)
          expect(b1.binding.containerID).not.toBe(b2.binding.containerID)

          // Destroying idSlash must NOT delete idUnder's container.
          yield* driver.destroy({ workspaceID: idSlash, binding: null })
          const checkSecond = spawnSync("docker", ["inspect", String(b2.binding.containerName)], { stdio: "ignore" })
          expect(checkSecond.status).toBe(0)

          // R06: Closing the Scope of a running in-container `sleep 60` kills the process inside the container.
          const marker = `omnixa_sleep_${crypto.randomUUID().slice(0, 8)}`
          yield* Effect.scoped(
            Effect.gen(function* () {
              const envDriver = yield* driver.connect({
                workspaceID: idUnder,
                binding: b2.binding,
                saveBinding: () => Effect.void,
              })
              yield* Effect.scoped(
                Effect.gen(function* () {
                  yield* envDriver.spawner.spawn(
                    ChildProcess.make("sh", ["-c", `export OMNIXA_PROBE_TAG=${marker}; sleep 60`]),
                  )
                  yield* Effect.promise(() => new Promise((r) => setTimeout(r, 250)))
                }),
              )

              // Verify 0 surviving processes carrying our marker inside the container after Scope close.
              const probe = spawnSync(
                "docker",
                [
                  "exec",
                  String(b2.binding.containerName),
                  "sh",
                  "-c",
                  `grep -l "OMNIXA_PROBE_TAG=${marker}" /proc/[0-9]*/environ 2>/dev/null | wc -l`,
                ],
                { encoding: "utf8" },
              )
              expect(probe.stdout.trim()).toBe("0")

              // Also test explicit handle.kill() inside an open Scope.
              const marker2 = `omnixa_kill_${crypto.randomUUID().slice(0, 8)}`
              const handle = yield* envDriver.spawner.spawn(
                ChildProcess.make("sh", ["-c", `export OMNIXA_PROBE_TAG=${marker2}; sleep 60`]),
              )
              yield* Effect.promise(() => new Promise((r) => setTimeout(r, 250)))
              yield* handle.kill()
              const probe2 = spawnSync(
                "docker",
                [
                  "exec",
                  String(b2.binding.containerName),
                  "sh",
                  "-c",
                  `grep -l "OMNIXA_PROBE_TAG=${marker2}" /proc/[0-9]*/environ 2>/dev/null | wc -l`,
                ],
                { encoding: "utf8" },
              )
              expect(probe2.stdout.trim()).toBe("0")

              // F01 (R06): Target that clears its environment via `env -i` MUST still be killed
              // on Scope close AND on handle.kill() via recorded PID/PGID/SID/PPID tracking.
              const probeSleepCmd = (duration: string) =>
                `for f in /proc/[0-9]*/cmdline; do pid=\${f#/proc/}; pid=\${pid%/cmdline}; [ "$pid" = "$$" ] && continue; tr '\\0' ' ' < "$f" 2>/dev/null | grep -q "^sleep ${duration} *$" && echo "$pid"; done | wc -l`

              const cleanDurationA = "61"
              yield* Effect.scoped(
                Effect.gen(function* () {
                  yield* envDriver.spawner.spawn(
                    ChildProcess.make("env", [
                      "-i",
                      "PATH=/usr/bin:/bin",
                      "sh",
                      "-c",
                      `sleep ${cleanDurationA} & wait`,
                    ]),
                  )
                  yield* Effect.promise(() => new Promise((r) => setTimeout(r, 250)))
                }),
              )
              const probeCleanScope = spawnSync(
                "docker",
                ["exec", String(b2.binding.containerName), "sh", "-c", probeSleepCmd(cleanDurationA)],
                { encoding: "utf8" },
              )
              expect(probeCleanScope.stdout.trim()).toBe("0")

              const cleanDurationB = "62"
              const cleanHandle = yield* envDriver.spawner.spawn(
                ChildProcess.make("env", ["-i", "PATH=/usr/bin:/bin", "sh", "-c", `exec sleep ${cleanDurationB}`]),
              )
              yield* Effect.promise(() => new Promise((r) => setTimeout(r, 250)))
              yield* cleanHandle.kill()
              const probeCleanKill = spawnSync(
                "docker",
                ["exec", String(b2.binding.containerName), "sh", "-c", probeSleepCmd(cleanDurationB)],
                { encoding: "utf8" },
              )
              expect(probeCleanKill.stdout.trim()).toBe("0")

              // P3: Normal completing commands must clean up their .omnixa-exec-*.pids tracking files.
              const okHandle = yield* envDriver.spawner.spawn(ChildProcess.make("sh", ["-c", "echo ok"]))
              expect(Number(yield* okHandle.exitCode)).toBe(0)
              const leftoverPids = spawnSync(
                "docker",
                [
                  "exec",
                  String(b2.binding.containerName),
                  "sh",
                  "-c",
                  "ls -A /tmp/.omnixa-exec-*.pids 2>/dev/null | wc -l",
                ],
                { encoding: "utf8" },
              )
              expect(leftoverPids.stdout.trim()).toBe("0")
            }),
          )
        } finally {
          yield* driver.destroy({ workspaceID: idSlash, binding: null }).pipe(Effect.ignore)
          yield* driver.destroy({ workspaceID: idUnder, binding: null }).pipe(Effect.ignore)
        }
      }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node))),
    30_000,
  )
})

environmentConformance(
  "docker container environment",
  () =>
    Effect.gen(function* () {
      const hostSpawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const driver = ContainerWorkspaceDriver.make({
        spawner: hostSpawner,
        image: CONTAINER_IMAGE,
        workdir: "/workspace",
        network: "none",
        namePrefix: "omnixa-test-conf",
      })
      const workspaceID = Workspace.ID.create()
      const { binding } = yield* driver.create({ workspaceID })
      const envDriver = yield* Effect.scoped(driver.connect({ workspaceID, binding, saveBinding: () => Effect.void }))
      const root = `/workspace/conf-${crypto.randomUUID()}`
      return {
        files: makeFiles(envDriver),
        root,
        symlink: (target: string, link: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* envDriver.spawner.spawn(ChildProcess.make("ln", ["-s", "--", target, link]))
              const code = yield* handle.exitCode
              if (code !== 0) throw new Error(`ln -s failed with exit code ${code}`)
            }),
          ).pipe(Effect.orDie),
        dispose: driver.destroy({ workspaceID, binding }).pipe(Effect.ignore),
      }
    }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node))),
  !dockerAvailable,
)
