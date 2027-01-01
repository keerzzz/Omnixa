import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { ChildProcess } from "effect/process"
import { LayerNode } from "../src/effect/layer-node.js"
import { CrossSpawnSpawner } from "../src/cross-spawn-spawner.js"
import { AppProcess } from "../src/process.js"

const layer = LayerNode.compile(AppProcess.node)
const posixTest = process.platform === "win32" ? test.skip : test

function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "EPERM"
  }
}

async function waitForFile(filePath: string, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await Bun.file(filePath).exists()) {
      const text = (await Bun.file(filePath).text()).trim()
      if (text) return text
    }
    await Bun.sleep(25)
  }
  throw new Error(`Timed out waiting for ${filePath}`)
}

async function waitForExit(pids: readonly number[], timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (pids.every((pid) => !isAlive(pid))) return true
    await Bun.sleep(25)
  }
  return pids.every((pid) => !isAlive(pid))
}

describe("CrossSpawnSpawner stdin broken pipe handling", () => {
  test("returns child exit code and stderr when child exits before reading stdin", async () => {
    const payloads = ["short\0payload\0", "x".repeat(128 * 1024)]

    for (const payload of payloads) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const result = await Effect.runPromise(
          Effect.gen(function* () {
            const proc = yield* AppProcess.Service
            return yield* proc.run(
              ChildProcess.make(process.execPath, ["-e", 'process.stderr.write("early-exit"); process.exit(128)']),
              { stdin: payload },
            )
          }).pipe(Effect.provide(layer)),
        )

        expect(result.exitCode).toBe(128)
        expect(result.stderr.toString("utf8")).toBe("early-exit")
      }
    }
  })

  test("preserves normal stdin piping when child reads all input", async () => {
    const expected = "alpha\0beta\0gamma\0"
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const proc = yield* AppProcess.Service
        return yield* proc.run(
          ChildProcess.make(process.execPath, [
            "-e",
            "const text = await new Response(Bun.stdin.stream()).text(); process.stdout.write(text)",
          ]),
          { stdin: expected },
        )
      }).pipe(Effect.provide(layer)),
    )

    expect(result.exitCode).toBe(0)
    expect(result.stdout.toString("utf8")).toBe(expected)
  })
})

describe("CrossSpawnSpawner POSIX escaped-PGID descendant cleanup", () => {
  posixTest("terminates detached child and grandchild processes that escaped the spawned PGID", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "omnixa-pgid-clean-"))
    const pidFile = path.join(dir, "pids.txt")
    const escapedPids: number[] = []
    try {
      const parentScript = `
        import { spawn } from "node:child_process"
        import { writeFileSync } from "node:fs"
        const grandchildCode = 'setInterval(() => {}, 10000)'
        const childCode = \`
          import { spawn } from "node:child_process"
          import { writeFileSync } from "node:fs"
          const grand = spawn(process.execPath, ["-e", \${JSON.stringify(grandchildCode)}], { stdio: "ignore" })
          writeFileSync(\${JSON.stringify(${JSON.stringify(pidFile)})}, String(process.pid) + "," + String(grand.pid))
          setInterval(() => {}, 10000)
        \`
        const detached = spawn(process.execPath, ["-e", childCode], { detached: true, stdio: "ignore" })
        detached.unref()
        setInterval(() => {}, 10000)
      `
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const spawner = yield* AppProcess.Service
            const handle = yield* spawner.spawn(
              ChildProcess.make(process.execPath, ["-e", parentScript], {
                stdout: "ignore",
                stderr: "ignore",
                forceKillAfter: "2 seconds",
              }),
            )
            yield* Effect.addFinalizer(() =>
              CrossSpawnSpawner.reapEscapedPosixDescendants(Number(handle.pid), {
                terminateRoot: () =>
                  Effect.gen(function* () {
                    if (!(yield* handle.isRunning)) return
                    yield* handle.kill({ killSignal: "SIGTERM", forceKillAfter: "2 seconds" })
                  }),
                forceKillAfter: "2 seconds",
              }),
            )
            const content = yield* Effect.promise(() => waitForFile(pidFile))
            for (const value of content.split(",")) {
              const pid = Number(value)
              if (Number.isInteger(pid) && pid > 0) escapedPids.push(pid)
            }
            expect(escapedPids).toHaveLength(2)
            expect(escapedPids.every((pid) => isAlive(pid))).toBe(true)
          }),
        ).pipe(Effect.provide(layer)),
      )

      expect(await waitForExit(escapedPids)).toBe(true)
    } finally {
      for (const pid of escapedPids) {
        try {
          process.kill(pid, "SIGKILL")
        } catch {
          // Already exited.
        }
      }
      await rm(dir, { recursive: true, force: true })
    }
  })

  posixTest("escalates to SIGKILL when an escaped-PGID descendant ignores SIGTERM", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "omnixa-pgid-sigkill-"))
    const pidFile = path.join(dir, "stubborn.pid")
    const escapedPids: number[] = []
    try {
      const parentScript = `
        import { spawn } from "node:child_process"
        const childCode = \`
          import { writeFileSync } from "node:fs"
          process.on("SIGTERM", () => {})
          writeFileSync(\${JSON.stringify(${JSON.stringify(pidFile)})}, String(process.pid))
          setInterval(() => {}, 10000)
        \`
        const detached = spawn(process.execPath, ["-e", childCode], { detached: true, stdio: "ignore" })
        detached.unref()
        setInterval(() => {}, 10000)
      `
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const spawner = yield* AppProcess.Service
            const handle = yield* spawner.spawn(
              ChildProcess.make(process.execPath, ["-e", parentScript], {
                stdout: "ignore",
                stderr: "ignore",
                forceKillAfter: "200 millis",
              }),
            )
            yield* Effect.addFinalizer(() =>
              CrossSpawnSpawner.reapEscapedPosixDescendants(Number(handle.pid), {
                terminateRoot: () =>
                  Effect.gen(function* () {
                    if (!(yield* handle.isRunning)) return
                    yield* handle.kill({ killSignal: "SIGTERM", forceKillAfter: "200 millis" })
                  }),
                forceKillAfter: "200 millis",
              }),
            )
            const pid = Number(yield* Effect.promise(() => waitForFile(pidFile)))
            escapedPids.push(pid)
            expect(isAlive(pid)).toBe(true)
          }),
        ).pipe(Effect.provide(layer)),
      )

      expect(await waitForExit(escapedPids)).toBe(true)
    } finally {
      for (const pid of escapedPids) {
        try {
          process.kill(pid, "SIGKILL")
        } catch {
          // Already exited.
        }
      }
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("parses POSIX/BSD ps rows with lstart generations, dead states, and fail-closed missing timestamps", () => {
    const rows = CrossSpawnSpawner.parsePsProcessTable(
      [
        "  100    50   100 Ss  Fri Dec  5 09:05:01 2026",
        "  200   100   200 S+  Fri Dec 18 01:32:23 2026",
        "  201   200   200 Z+  Fri Dec 18 01:32:24 2026",
        "  202   100   202 X   Fri Dec 18 01:32:25 2026",
        "  203   100   203 S",
        "  204   100   204 S   not-a-valid-lstart",
        "  bad   line",
        "",
      ].join("\n"),
    )

    expect(rows).toEqual([
      { pid: 100, ppid: 50, pgid: 100, startTime: "ps:Fri Dec 5 09:05:01 2026", dead: false },
      { pid: 200, ppid: 100, pgid: 200, startTime: "ps:Fri Dec 18 01:32:23 2026", dead: false },
      { pid: 201, ppid: 200, pgid: 200, startTime: "ps:Fri Dec 18 01:32:24 2026", dead: true },
      { pid: 202, ppid: 100, pgid: 202, startTime: "ps:Fri Dec 18 01:32:25 2026", dead: true },
      { pid: 203, ppid: 100, pgid: 203, startTime: undefined, dead: false },
      { pid: 204, ppid: 100, pgid: 204, startTime: undefined, dead: false },
    ])
  })

  test("refuses to signal or wait on non-Linux ps entries whose PID generation changed, turned zombie, or lacked lstart", async () => {
    const initialPs = CrossSpawnSpawner.parsePsProcessTable(
      [
        "   50     1    50 Ss  Fri Dec 18 01:00:00 2026",
        "  100    50   100 S   Fri Dec 18 01:00:01 2026",
        "  200   100   200 Ss  Fri Dec 18 01:00:02 2026",
        "  201   200   200 S   Fri Dec 18 01:00:03 2026",
        "  202   100   202 S",
      ].join("\n"),
    )
    // Before SIGKILL escalation, PID 200 exits and is reused by an unrelated process
    // with a new lstart and its own child (PID 300). PID 201 ignores SIGTERM and stays alive.
    const reusedPs = CrossSpawnSpawner.parsePsProcessTable(
      [
        "   50     1    50 Ss  Fri Dec 18 01:00:00 2026",
        "  200     1   200 Ss  Fri Dec 18 01:00:09 2026",
        "  300   200   300 S   Fri Dec 18 01:00:09 2026",
        "  201     1   200 S   Fri Dec 18 01:00:03 2026",
      ].join("\n"),
    )
    const zombiePs = CrossSpawnSpawner.parsePsProcessTable(
      [
        "   50     1    50 Ss  Fri Dec 18 01:00:00 2026",
        "  200     1   200 Ss  Fri Dec 18 01:00:09 2026",
        "  300   200   300 S   Fri Dec 18 01:00:09 2026",
        "  201     1   200 Z+  Fri Dec 18 01:00:03 2026",
      ].join("\n"),
    )
    const rowMap = (rows: ReadonlyArray<CrossSpawnSpawner.PosixProcessRow>) =>
      new Map(rows.map((row) => [row.pid, row]))

    let phase: "initial" | "reused" | "zombie" = "initial"
    const currentRows = () => {
      if (phase === "initial") return initialPs
      if (phase === "reused") return reusedPs
      return zombiePs
    }
    const signals: Array<readonly [target: number, signal: NodeJS.Signals]> = []
    let rootTerminated = 0

    await Effect.runPromise(
      CrossSpawnSpawner.reapEscapedPosixDescendants(100, {
        terminateRoot: () =>
          Effect.sync(() => {
            rootTerminated += 1
          }),
        forceKillAfter: "40 millis",
        ops: {
          ownPid: 50,
          readProcessTable: () => currentRows(),
          readTrackedMap: () => rowMap(currentRows()),
          signalTarget: (target, sig) => {
            signals.push([target, sig])
            if (target === 200 && sig === "SIGTERM") phase = "reused"
            if (target === 201 && sig === "SIGKILL") phase = "zombie"
            return true
          },
        },
      }),
    )

    expect(rootTerminated).toBe(1)
    // Phase 1 (SIGTERM) signals 201, -200, 200 and skips 202 (missing lstart).
    // Phase 2 (SIGKILL) sees PID 200 reused (new lstart) and refuses to signal
    // -200, 200, or unrelated child 300; only still-matching PID 201 receives SIGKILL.
    // Phase 3 stops waiting as soon as PID 201 becomes zombie Z+.
    expect(signals).toEqual([
      [201, "SIGTERM"],
      [-200, "SIGTERM"],
      [200, "SIGTERM"],
      [201, "SIGKILL"],
    ])
  })

  test("stops traversing rootPid when the same parent reuses rootPid between SIGTERM and SIGKILL escalation", async () => {
    const initialPs = CrossSpawnSpawner.parsePsProcessTable(
      [
        "   50     1    50 Ss  Fri Dec 18 01:00:00 2026",
        "  100    50   100 S   Fri Dec 18 01:00:01 2026",
        "  200   100   200 Ss  Fri Dec 18 01:00:02 2026",
      ].join("\n"),
    )
    // Original root PID 100 exits and is immediately reused by a NEW child of
    // the SAME parent (ppid 50) with a newer lstart, spawning unrelated child 300.
    // Previously tracked escaped PID 200 ignores SIGTERM and remains alive.
    const reusedRootPs = CrossSpawnSpawner.parsePsProcessTable(
      [
        "   50     1    50 Ss  Fri Dec 18 01:00:00 2026",
        "  100    50   100 S   Fri Dec 18 01:00:09 2026",
        "  300   100   300 Ss  Fri Dec 18 01:00:09 2026",
        "  200     1   200 Ss  Fri Dec 18 01:00:02 2026",
      ].join("\n"),
    )
    const afterKillPs = CrossSpawnSpawner.parsePsProcessTable(
      [
        "   50     1    50 Ss  Fri Dec 18 01:00:00 2026",
        "  100    50   100 S   Fri Dec 18 01:00:09 2026",
        "  300   100   300 Ss  Fri Dec 18 01:00:09 2026",
      ].join("\n"),
    )
    const rowMap = (rows: ReadonlyArray<CrossSpawnSpawner.PosixProcessRow>) =>
      new Map(rows.map((row) => [row.pid, row]))

    let phase: "initial" | "reusedRoot" | "afterKill" = "initial"
    const currentRows = () => {
      if (phase === "initial") return initialPs
      if (phase === "reusedRoot") return reusedRootPs
      return afterKillPs
    }
    const signals: Array<readonly [target: number, signal: NodeJS.Signals]> = []

    await Effect.runPromise(
      CrossSpawnSpawner.reapEscapedPosixDescendants(100, {
        terminateRoot: () => Effect.void,
        forceKillAfter: "30 millis",
        ops: {
          ownPid: 50,
          readProcessTable: () => currentRows(),
          readTrackedMap: () => rowMap(currentRows()),
          signalTarget: (target, sig) => {
            signals.push([target, sig])
            if (target === 200 && sig === "SIGTERM") phase = "reusedRoot"
            if (target === 200 && sig === "SIGKILL") phase = "afterKill"
            return true
          },
        },
      }),
    )

    // Reused root PID 100 (same ppid=50, newer lstart) and its child 300 must
    // never be traversed or signaled; only previously tracked PID 200 is escalated.
    expect(signals).toEqual([
      [-200, "SIGTERM"],
      [200, "SIGTERM"],
      [-200, "SIGKILL"],
      [200, "SIGKILL"],
    ])
  })

  test("refuses to traverse rootPid when root generation is missing, null, or mismatched before teardown", async () => {
    const missingRootStartPs = CrossSpawnSpawner.parsePsProcessTable(
      [
        "   50     1    50 Ss  Fri Dec 18 01:00:00 2026",
        "  100    50   100 S",
        "  200   100   200 Ss  Fri Dec 18 01:00:02 2026",
      ].join("\n"),
    )
    const reusedBeforeTeardownPs = CrossSpawnSpawner.parsePsProcessTable(
      [
        "   50     1    50 Ss  Fri Dec 18 01:00:00 2026",
        "  100    50   100 S   Fri Dec 18 01:00:09 2026",
        "  300   100   300 Ss  Fri Dec 18 01:00:09 2026",
      ].join("\n"),
    )
    const signals: Array<readonly [target: number, signal: NodeJS.Signals]> = []
    let reads = 0
    const makeOps = (rows: ReadonlyArray<CrossSpawnSpawner.PosixProcessRow>) => ({
      ownPid: 50,
      readProcessTable: () => {
        reads += 1

        return rows
      },
      readTrackedMap: () => new Map(rows.map((row) => [row.pid, row])),
      signalTarget: (target: number, sig: NodeJS.Signals) => {
        signals.push([target, sig])
        return true
      },
    })

    // 1. Root row lacks a verifiable lstart -> fail closed.
    await Effect.runPromise(
      CrossSpawnSpawner.reapEscapedPosixDescendants(100, {
        terminateRoot: () => Effect.void,
        forceKillAfter: "20 millis",
        ops: makeOps(missingRootStartPs),
      }),
    )
    // 2. Root PID was already reused by the same parent before teardown started.
    await Effect.runPromise(
      CrossSpawnSpawner.reapEscapedPosixDescendants(100, {
        terminateRoot: () => Effect.void,
        forceKillAfter: "20 millis",
        rootStartTime: "ps:Fri Dec 18 01:00:01 2026",
        ops: makeOps(reusedBeforeTeardownPs),
      }),
    )
    // 3. Spawn-time generation capture failed (explicit null) -> fail closed.
    await Effect.runPromise(
      CrossSpawnSpawner.reapEscapedPosixDescendants(100, {
        terminateRoot: () => Effect.void,
        forceKillAfter: "20 millis",
        rootStartTime: null,
        ops: makeOps(reusedBeforeTeardownPs),
      }),
    )

    expect(reads).toBe(3)
    expect(signals).toEqual([])
  })

  test("ignores unrelated rootPid whose ppid is not the current process", async () => {
    const unrelatedPs = CrossSpawnSpawner.parsePsProcessTable(
      [
        "   50     1    50 Ss  Fri Dec 18 01:00:00 2026",
        "  100     1   100 S   Fri Dec 18 01:00:01 2026",
        "  200   100   200 Ss  Fri Dec 18 01:00:02 2026",
      ].join("\n"),
    )
    const signals: Array<readonly [target: number, signal: NodeJS.Signals]> = []

    let inspected = false

    await Effect.runPromise(
      CrossSpawnSpawner.reapEscapedPosixDescendants(100, {
        terminateRoot: () => Effect.void,
        forceKillAfter: "20 millis",
        ops: {
          ownPid: 50,
          readProcessTable: () => {
            inspected = true

            return unrelatedPs
          },
          readTrackedMap: () => new Map(unrelatedPs.map((row) => [row.pid, row])),
          signalTarget: (target, sig) => {
            signals.push([target, sig])
            return true
          },
        },
      }),
    )

    expect(inspected).toBeTrue()
    expect(signals).toEqual([])
  })

  posixTest("reads a verifiable ps lstart generation for the current POSIX process", () => {
    const tableRow = CrossSpawnSpawner.readPsProcessTable().find((row) => row.pid === process.pid)
    const mapRow = CrossSpawnSpawner.readPsProcessMap([process.pid]).get(process.pid)
    expect(tableRow?.startTime).toMatch(/^ps:[A-Za-z]{3} [A-Za-z]{3} \d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/)
    expect(tableRow?.dead).toBe(false)
    expect(mapRow?.startTime).toBe(tableRow?.startTime)
    expect(mapRow?.dead).toBe(false)
  })
})
