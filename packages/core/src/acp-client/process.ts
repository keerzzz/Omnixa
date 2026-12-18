export * as AcpProcessConnection from "./process.js"

import { Effect, Queue, Stream } from "effect"
import { ChildProcess } from "effect/process"
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import { ndJsonStream } from "@agentclientprotocol/sdk"
import { CrossSpawnSpawner } from "@omnixa/util/cross-spawn-spawner"
import type { AcpConnectionFactory } from "../tool/acp"
import { makeClientConnection } from "./connection.js"

/**
 * Spawn a long-lived ACP bridge process (`claude-code-acp`/`codex-acp`) over
 * stdio and wrap it as a client connection.
 *
 * The returned effect requires `Scope.Scope`: the adapter's `Effect.acquireRelease`
 * provides it, so the bridge process lives exactly as long as the turn and is
 * killed when the scope closes (success, failure, timeout, or interrupt).
 */
export function makeBridgeConnectionFactory(input: {
  command: string
  args: readonly string[]
  env?: Readonly<Record<string, string | undefined>>
}): AcpConnectionFactory {
  return ({ cwd, onUpdate, requestPermission, readTextFile }) =>
    Effect.gen(function* () {
      const spawner = yield* Effect.serviceOption(ChildProcessSpawner)
      if (spawner._tag === "None") {
        return yield* Effect.fail(new Error(`ACP bridge "${input.command}" unavailable (no process spawner)`))
      }
      const outbox = yield* Queue.unbounded<{ chunk: Uint8Array; complete: PromiseWithResolvers<void> }>()
      const stdin = Stream.fromQueue(outbox).pipe(
        Stream.mapEffect((item) =>
          Effect.sync(() => {
            item.complete.resolve()
            return item.chunk
          }),
        ),
      )
      const handle = yield* spawner.value.spawn(
        ChildProcess.make(input.command, [...input.args], {
          cwd,
          ...(input.env !== undefined ? { env: input.env, extendEnv: false } : { extendEnv: true }),
          stdin: { stream: stdin, endOnDone: false },
          stdout: "pipe",
          stderr: "ignore",
          forceKillAfter: "3 seconds",
        }),
      )
      // Capture rootPid's POSIX startTime right after spawn so teardown refuses
      // to traverse a reused PID even if the bridge exited before the finalizer.
      const rootStartTime = CrossSpawnSpawner.readPosixProcessStartTime(Number(handle.pid))
      // Reap detached/setsid POSIX descendants (e.g. OpenCode standalone server +
      // MCP children) before the spawner finalizer terminates the bridge PGID.
      yield* Effect.addFinalizer(() =>
        CrossSpawnSpawner.reapEscapedPosixDescendants(Number(handle.pid), {
          terminateRoot: () =>
            Effect.gen(function* () {
              if (!(yield* handle.isRunning)) return
              yield* handle.kill({ killSignal: "SIGTERM", forceKillAfter: "3 seconds" })
            }),
          forceKillAfter: "3 seconds",
          rootStartTime: rootStartTime ?? null,
        }),
      )
      // Keep one stdin sink operation for the whole ACP session. Running the
      // effect-native sink once per frame can complete that sink after the first
      // prompt, so a later session/cancel notification is accepted locally but
      // never reaches the child process.
      const output = new WritableStream<Uint8Array>({
        write(chunk) {
          const complete = Promise.withResolvers<void>()
          return Effect.runPromise(
            Queue.offer(outbox, { chunk, complete }).pipe(
              Effect.flatMap((accepted) =>
                accepted
                  ? Effect.raceFirst(
                      Effect.promise(() =>
                        complete.promise.then(
                          // The process stdin sink consumes the queue on its own scoped
                          // fiber. Yield one event-loop turn after it pulls the frame so
                          // scope teardown cannot kill the bridge before the pipe write.
                          () => new Promise<void>((resolve) => setImmediate(resolve)),
                        ),
                      ),
                      handle.exitCode.pipe(
                        Effect.flatMap((code) =>
                          Effect.fail(new Error(`ACP bridge "${input.command}" exited with code ${code}`)),
                        ),
                      ),
                    )
                  : Effect.fail(new Error("ACP bridge stdin is closed")),
              ),
              Effect.tapError((error) =>
                Effect.sync(() => {
                  complete.reject(error)
                }),
              ),
            ),
          )
        },
      })
      const inputStream = Stream.toReadableStream(handle.stdout)
      return makeClientConnection(ndJsonStream(output, inputStream), { onUpdate, requestPermission, readTextFile })
    })
}
