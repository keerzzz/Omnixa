export * as ContainerWorkspaceDriver from "./container.js"

import crypto from "node:crypto"
import { collectStream } from "@omnixa/util/process"
import { Duration, Effect, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import type { EnvironmentDriver } from "../environment/driver.js"
import { WorkspaceDriver } from "./driver.js"

const MAX_CLI_OUTPUT = 256 * 1024
const EXEC_ID_ENV = "OMNIXA_EXEC_ID"

const ContainerBindingSchema = Schema.Struct({
  containerID: Schema.String,
  containerName: Schema.String,
  image: Schema.String,
  runtime: Schema.Literals(["docker", "podman"]),
  workdir: Schema.String,
  suspended: Schema.optionalKey(Schema.Boolean),
})

export interface Options {
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
  readonly image: string
  /** Container runtime CLI ("docker" or "podman"); defaults to "docker". */
  readonly runtime?: "docker" | "podman"
  /** Default working directory inside the container; defaults to "/workspace". */
  readonly workdir?: string
  /** Docker/Podman `--network` mode on creation; defaults to "none" (fail-closed egress). */
  readonly network?: string
  /** Optional memory ceiling (e.g. "1g"). */
  readonly memory?: string
  /** Optional process count ceiling (defaults to 256). */
  readonly pidsLimit?: number
  /** Deterministic container name prefix; defaults to "omnixa-ws". */
  readonly namePrefix?: string
}

interface CliResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

/**
 * Collision-free deterministic container name derived from the exact raw workspaceID.
 * Distinct valid Workspace IDs such as `wrk_review/a` and `wrk_review_a` always hash to distinct names.
 */
function deterministicName(prefix: string, workspaceID: string) {
  const safe = workspaceID.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 24)
  const digest = crypto.createHash("sha256").update(workspaceID).digest("hex").slice(0, 16)
  return `${prefix}-${safe}-${digest}`
}

function isMissingContainerError(stderr: string) {
  return /no such (?:container|object)/i.test(stderr)
}

function isNameConflictError(stderr: string) {
  return /already in use|conflict/i.test(stderr)
}

const EXEC_WRAPPER_SCRIPT =
  'id="$1"; shift; pidfile="/tmp/.omnixa-exec-$id-$$.pids"; printf "%d\\n" "$$" > "$pidfile"; (exec "$@"); status=$?; rm -f "$pidfile"; exit "$status"'

function rewriteCommandForExec(
  runtime: "docker" | "podman",
  containerName: string,
  execID: string,
  command: ChildProcess.Command,
): ChildProcess.Command {
  if (command._tag === "PipedCommand") {
    return ChildProcess.pipeTo(
      rewriteCommandForExec(runtime, containerName, execID, command.left),
      rewriteCommandForExec(runtime, containerName, execID, command.right),
      command.options,
    )
  }

  const args: string[] = ["exec", "-i", "-e", `${EXEC_ID_ENV}=${execID}`]
  if (command.options.cwd) {
    args.push("-w", command.options.cwd)
  }
  if (command.options.env) {
    for (const [key, value] of Object.entries(command.options.env)) {
      if (value !== undefined && key !== EXEC_ID_ENV) args.push("-e", `${key}=${value}`)
    }
  }
  // Record the exec root PID (which is also its own PGID & SID under `docker exec`) before
  // `exec "$@"` so cancellation still tracks and kills the full process tree even if the
  // target clears its environment via `env -i`.
  args.push(containerName, "sh", "-c", EXEC_WRAPPER_SCRIPT, "omnixa-exec", execID, command.command, ...command.args)

  return ChildProcess.make(runtime, args, {
    stdin: command.options.stdin,
    stdout: command.options.stdout,
    stderr: command.options.stderr,
    additionalFds: command.options.additionalFds,
    extendEnv: true,
  })
}

// Pure POSIX /proc kill loop that does NOT rely on environment inheritance (survives `env -i`).
// Matches processes by recorded root PIDs, PGID, SID, transitive PPID ancestry, and fallback
// OMNIXA_EXEC_ID environ, sends SIGKILL, and waits until zero matching processes remain.
const KILL_EXEC_SCRIPT = `
id="$1"

# If cancellation raced right after spawn, wait briefly for any exec wrapper leg to record its PID.
w=0
while [ "$w" -lt 10 ]; do
  found=0
  for pf in /tmp/.omnixa-exec-"$id"-*.pids; do
    if [ -f "$pf" ]; then
      found=1
      break
    fi
  done
  [ "$found" -eq 1 ] && break
  sleep 0.02
  w=$((w + 1))
done

roots=" "
for pf in /tmp/.omnixa-exec-"$id"-*.pids; do
  [ -f "$pf" ] || continue
  while IFS= read -r rp; do
    case "$rp" in
      ''|*[!0-9]*) continue ;;
    esac
    roots="$roots$rp "
  done < "$pf"
done

for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  victims="$roots"
  # Expand victims via PGID, SID, environ fallback, and transitive PPID closure.
  changed=1
  while [ "$changed" -eq 1 ]; do
    changed=0
    for f in /proc/[0-9]*/stat; do
      [ -r "$f" ] || continue
      pid="\${f#/proc/}"
      pid="\${pid%/stat}"
      [ "$pid" = "$$" ] && continue
      [ "$pid" = "1" ] && continue
      case "$victims" in
        *" $pid "*) continue ;;
      esac
      IFS= read -r line < "$f" 2>/dev/null || continue
      tail="\${line##*) }"
      set -- $tail
      ppid="$2"
      pgrp="$3"
      sid="$4"
      matched=0
      case "$roots" in
        *" $pgrp "*|*" $sid "*) matched=1 ;;
      esac
      if [ "$matched" -eq 0 ]; then
        case "$victims" in
          *" $ppid "*) matched=1 ;;
        esac
      fi
      if [ "$matched" -eq 0 ] && [ -r "/proc/$pid/environ" ]; then
        if tr '\\0' '\\n' < "/proc/$pid/environ" 2>/dev/null | grep -qx "${EXEC_ID_ENV}=$id"; then
          matched=1
        fi
      fi
      if [ "$matched" -eq 1 ]; then
        victims="$victims$pid "
        changed=1
      fi
    done
  done

  alive=0
  for rp in $roots; do
    kill -9 "-$rp" 2>/dev/null || true
  done
  for pid in $victims; do
    if [ -d "/proc/$pid" ]; then
      IFS= read -r line < "/proc/$pid/stat" 2>/dev/null || continue
      tail="\${line##*) }"
      set -- $tail
      [ "$1" = "Z" ] && continue
      alive=1
      kill -9 "$pid" 2>/dev/null || true
    fi
  done
  if [ "$alive" -eq 0 ]; then
    rm -f /tmp/.omnixa-exec-"$id"-*.pids
    exit 0
  fi
  sleep 0.05
done
rm -f /tmp/.omnixa-exec-"$id"-*.pids
exit 1
`

export function make(options: Options): WorkspaceDriver.Interface {
  const runtime = options.runtime ?? "docker"
  const workdir = options.workdir ?? "/workspace"
  const network = options.network ?? "none"
  const pidsLimit = options.pidsLimit ?? 256
  const namePrefix = options.namePrefix ?? "omnixa-ws"

  const runCli = (args: readonly string[]): Effect.Effect<CliResult, WorkspaceDriver.Error> =>
    Effect.scoped(
      Effect.gen(function* () {
        const cmd = ChildProcess.make(runtime, args, { extendEnv: true })
        const handle = yield* options.spawner
          .spawn(cmd)
          .pipe(
            Effect.mapError(
              (cause) => new WorkspaceDriver.Error({ message: `Failed spawning ${runtime} ${args[0] ?? ""}`, cause }),
            ),
          )
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            collectStream(handle.stdout, MAX_CLI_OUTPUT),
            collectStream(handle.stderr, MAX_CLI_OUTPUT),
            handle.exitCode,
          ],
          { concurrency: "unbounded" },
        ).pipe(
          Effect.mapError(
            (cause) => new WorkspaceDriver.Error({ message: `Failed running ${runtime} ${args[0] ?? ""}`, cause }),
          ),
        )
        const decoder = new TextDecoder()
        return {
          exitCode,
          stdout: decoder.decode(stdout.buffer).trim(),
          stderr: decoder.decode(stderr.buffer).trim(),
        }
      }),
    )

  const inspectContainer = (name: string, expectedWorkspaceID: string) =>
    Effect.gen(function* () {
      const res = yield* runCli([
        "inspect",
        "--format",
        '{{.Id}}\t{{.State.Running}}\t{{index .Config.Labels "omnixa.workspace_id"}}',
        name,
      ])
      if (res.exitCode !== 0) {
        if (isMissingContainerError(res.stderr)) return undefined
        return yield* new WorkspaceDriver.Error({
          message: `${runtime} inspect failed for ${name}: ${res.stderr || `exit ${res.exitCode}`}`,
        })
      }
      const [id, running, label] = res.stdout.split("\t")
      if (!id) return undefined
      if (label !== expectedWorkspaceID) {
        return yield* new WorkspaceDriver.Error({
          message: `Container '${name}' belongs to workspace '${label ?? ""}', not '${expectedWorkspaceID}'; refusing to adopt or modify.`,
        })
      }
      return { id, running: running === "true" }
    })

  const startContainer = (name: string) =>
    Effect.gen(function* () {
      const res = yield* runCli(["start", name])
      if (res.exitCode !== 0) {
        yield* new WorkspaceDriver.Error({
          message: `${runtime} start failed for ${name}: ${res.stderr || `exit ${res.exitCode}`}`,
        })
      }
    })

  const killExecInContainer = (containerRuntime: "docker" | "podman", containerName: string, execID: string) =>
    Effect.scoped(
      Effect.gen(function* () {
        const cmd = ChildProcess.make(
          containerRuntime,
          ["exec", containerName, "sh", "-c", KILL_EXEC_SCRIPT, "omnixa-kill", execID],
          { extendEnv: true },
        )
        const handle = yield* options.spawner.spawn(cmd)
        yield* handle.exitCode
      }),
    ).pipe(Effect.timeoutOption(Duration.seconds(5)), Effect.ignore)

  const toBinding = (
    containerID: string,
    containerName: string,
    suspended = false,
  ): WorkspaceDriver.Binding => ({
    containerID,
    containerName,
    image: options.image,
    runtime,
    workdir,
    suspended,
  })

  return WorkspaceDriver.make({
    create: ({ workspaceID }) =>
      Effect.gen(function* () {
        const containerName = deterministicName(namePrefix, workspaceID)
        const existing = yield* inspectContainer(containerName, workspaceID)
        if (existing) {
          if (!existing.running) yield* startContainer(containerName)
          return { binding: toBinding(existing.id, containerName, false) }
        }

        const runArgs: string[] = [
          "run",
          "-d",
          "--name",
          containerName,
          "--label",
          `omnixa.workspace_id=${workspaceID}`,
          "--workdir",
          workdir,
          "--network",
          network,
          "--cap-drop",
          "ALL",
          "--security-opt",
          "no-new-privileges:true",
          "--pids-limit",
          String(pidsLimit),
          ...(options.memory ? ["--memory", options.memory] : []),
          options.image,
          "sleep",
          "infinity",
        ]

        const created = yield* runCli(runArgs)
        if (created.exitCode !== 0) {
          // Concurrent create race on the same workspaceID -> adopt the winner only after verifying its label.
          if (isNameConflictError(created.stderr)) {
            const adopted = yield* inspectContainer(containerName, workspaceID)
            if (adopted) {
              if (!adopted.running) yield* startContainer(containerName)
              return { binding: toBinding(adopted.id, containerName, false) }
            }
          }
          return yield* new WorkspaceDriver.Error({
            message: `${runtime} run failed for ${containerName}: ${created.stderr || `exit ${created.exitCode}`}`,
          })
        }

        const ensured = yield* runCli(["exec", containerName, "mkdir", "-p", "--", workdir])
        if (ensured.exitCode !== 0) {
          return yield* new WorkspaceDriver.Error({
            message: `Failed initializing workdir ${workdir} in ${containerName}: ${ensured.stderr}`,
          })
        }

        return { binding: toBinding(created.stdout, containerName, false) }
      }),

    connect: ({ workspaceID, binding, saveBinding }) =>
      Effect.gen(function* () {
        const decoded = yield* Schema.decodeUnknownEffect(ContainerBindingSchema)(binding).pipe(
          Effect.mapError(
            (cause) => new WorkspaceDriver.Error({ message: "Invalid container workspace binding", cause }),
          ),
        )
        const state = yield* inspectContainer(decoded.containerName, workspaceID)
        if (!state) {
          return yield* new WorkspaceDriver.Error({
            message: `Container workspace ${decoded.containerName} no longer exists.`,
          })
        }
        if (!state.running) {
          yield* startContainer(decoded.containerName)
          yield* saveBinding(toBinding(state.id, decoded.containerName, false))
        }

        const spawner = ChildProcessSpawner.make((command) =>
          Effect.gen(function* () {
            const execID = crypto.randomUUID()
            const hostHandle = yield* options.spawner.spawn(
              rewriteCommandForExec(decoded.runtime, decoded.containerName, execID, command),
            )
            let completed = false
            const trackedExitCode = hostHandle.exitCode.pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  completed = true
                }),
              ),
            )

            const terminateTarget = (killOptions?: Parameters<typeof hostHandle.kill>[0]) =>
              Effect.gen(function* () {
                if (completed) return
                // Terminate every process in the container carrying this execID before reaping the host CLI.
                yield* killExecInContainer(decoded.runtime, decoded.containerName, execID)
                yield* hostHandle.kill(killOptions).pipe(Effect.ignore)
                yield* hostHandle.exitCode.pipe(Effect.timeoutOption(Duration.seconds(3)), Effect.ignore)
                completed = true
              })

            // Ensure closing the Effect Scope kills in-container processes instead of leaving orphans.
            yield* Effect.addFinalizer(() => terminateTarget({ killSignal: "SIGKILL" }))

            return ChildProcessSpawner.makeHandle({
              pid: hostHandle.pid,
              stdin: hostHandle.stdin,
              stdout: hostHandle.stdout,
              stderr: hostHandle.stderr,
              all: hostHandle.all,
              getInputFd: hostHandle.getInputFd,
              getOutputFd: hostHandle.getOutputFd,
              isRunning: hostHandle.isRunning,
              unref: hostHandle.unref,
              exitCode: trackedExitCode,
              kill: (killOptions) => terminateTarget(killOptions),
            })
          }),
        )

        const driver: EnvironmentDriver.Driver = { spawner }
        return driver
      }),

    suspendForIdle: ({ workspaceID, binding, saveBinding }) =>
      Effect.gen(function* () {
        const decoded = yield* Schema.decodeUnknownEffect(ContainerBindingSchema)(binding).pipe(
          Effect.mapError(
            (cause) => new WorkspaceDriver.Error({ message: "Invalid container workspace binding", cause }),
          ),
        )
        const existing = yield* inspectContainer(decoded.containerName, workspaceID)
        if (!existing) {
          yield* new WorkspaceDriver.Error({
            message: `Container workspace ${decoded.containerName} no longer exists.`,
          })
          return
        }
        const stopped = yield* runCli(["stop", "-t", "2", decoded.containerName])
        if (stopped.exitCode !== 0 && !isMissingContainerError(stopped.stderr)) {
          yield* new WorkspaceDriver.Error({
            message: `${runtime} stop failed for ${decoded.containerName}: ${stopped.stderr || `exit ${stopped.exitCode}`}`,
          })
        }
        yield* saveBinding({ ...decoded, suspended: true })
      }),

    destroy: ({ workspaceID, binding }) =>
      Effect.gen(function* () {
        const parsed = binding ? Schema.decodeUnknownOption(ContainerBindingSchema)(binding) : undefined
        const target =
          parsed && parsed._tag === "Some"
            ? parsed.value.containerName
            : deterministicName(namePrefix, workspaceID)
        const existing = yield* inspectContainer(target, workspaceID)
        if (!existing) return
        const removed = yield* runCli(["rm", "-f", target])
        if (removed.exitCode !== 0 && !isMissingContainerError(removed.stderr)) {
          yield* new WorkspaceDriver.Error({
            message: `${runtime} rm failed for ${target}: ${removed.stderr || `exit ${removed.exitCode}`}`,
          })
        }
      }),
  })
}
