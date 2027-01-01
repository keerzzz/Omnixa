import { expect, spyOn } from "bun:test"
import { renameSync } from "node:fs"
import { mkdtemp, rename, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { hasExited, waitForExit } from "./service-timing"

export async function serviceFixture() {
  const directory = await mkdtemp(join(tmpdir(), "omnixa-client-service-"))
  const registration = join(directory, "service.json")
  const processes: Bun.Subprocess[] = []
  const pids = new Set<number>()
  const starts = async () =>
    (
      await Bun.file(registration + ".starts")
        .text()
        .catch(() => "")
    )
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(Number)
  const command = (mode: string, ...args: string[]) => [
    process.execPath,
    join(import.meta.dir, "service.ts"),
    registration,
    mode,
    ...args,
  ]
  const expectStopped = async (owner: Bun.Subprocess) => {
    // Bun uses TerminateProcess(handle, 1) on Windows. No JS signal handler runs there.
    expect(await owner.exited).toBe(process.platform === "win32" ? 1 : 0)
    expect(hasExited(owner.pid)).toBe(true)
    if (process.platform !== "win32") expect(await Bun.file(registration + ".signal").text()).toBe("SIGTERM")
  }

  return {
    directory,
    registration,
    command,
    starts,
    expectStopped,
    async stopLingering(owner: Bun.Subprocess, stop: () => Promise<void>) {
      if (process.platform !== "win32") {
        await stop()
        expect(await Bun.file(registration + ".signal").text()).toBe("SIGTERM")
        return
      }
      // Only this owner must survive TERM after unregistering. Keep all PID probes and KILL real.
      const kill = process.kill.bind(process)
      const requests = spyOn(process, "kill").mockImplementation((pid, signal) => {
        if (pid !== owner.pid || signal !== "SIGTERM") return kill(pid, signal)
        renameSync(registration, registration + ".unregistered")
        return kill(pid, 0)
      })
      try {
        await stop()
        expect(requests.mock.calls.filter(([pid, signal]) => pid === owner.pid && signal !== 0)).toEqual([
          [owner.pid, "SIGTERM"],
          [owner.pid, "SIGKILL"],
        ])
      } finally {
        requests.mockRestore()
      }
      expect(await Bun.file(registration + ".unregistered").json()).toMatchObject({ pid: owner.pid })
      await expectStopped(owner)
    },
    async waitForStarts(count: number) {
      for (let attempt = 0; attempt < 600; attempt++) {
        const result = await starts()
        if (result.length >= count) return result
        await Bun.sleep(5)
      }
      throw new Error(`Timed out waiting for ${count} contenders`)
    },
    async release(pid: number, action: "fail" | "hang" | "ready") {
      const file = registration + `.release-${pid}`
      await Bun.write(file + ".tmp", action)
      await rename(file + ".tmp", file)
      if (action === "fail") await waitForExit(pid)
    },
    spawn(mode: string, ...args: string[]) {
      const subprocess = Bun.spawn(command(mode, ...args), { stdout: "ignore", stderr: "inherit" })
      processes.push(subprocess)
      return subprocess
    },
    // The service's parent execs `sleep`, which never reaps it, so SIGKILL leaves a zombie that
    // still answers `kill(pid, 0)`. Terminating the returned parent lets init reap the service.
    spawnUnreaped(mode: string, ...args: string[]) {
      const subprocess = Bun.spawn(["sh", "-c", '"$@" & exec sleep 60', "sh", ...command(mode, ...args)], {
        stdout: "ignore",
        stderr: "inherit",
      })
      processes.push(subprocess)
      return subprocess
    },
    // Service.ensure detaches contenders; track the elected process before asserting.
    track(pid: number) {
      pids.add(pid)
    },
    async waitForFile(file = registration) {
      for (let attempt = 0; attempt < 600; attempt++) {
        if (await Bun.file(file).exists()) return
        await Bun.sleep(5)
      }
      throw new Error(`Timed out waiting for ${file}`)
    },
    async [Symbol.asyncDispose]() {
      // Include detached contenders that never registered, even when an assertion fails.
      for (const pid of await starts()) pids.add(pid)
      await Promise.all([
        ...processes.map(async (subprocess) => {
          subprocess.kill("SIGTERM")
          await subprocess.exited
        }),
        ...[...pids].map(async (pid) => {
          try {
            process.kill(pid, "SIGTERM")
          } catch (error) {
            if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error
          }
          await waitForExit(pid)
        }),
      ]).finally(() => rm(directory, { recursive: true, force: true }))
    },
  }
}

export async function expectPortAvailable(url: string) {
  const server = Bun.serve({ port: Number(new URL(url).port), fetch: () => new Response() })
  await server.stop(true)
}
