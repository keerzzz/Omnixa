import { withEnsureTiming } from "../../src/service-timing"

const timing = {
  pollInterval: 20,
  requestTimeout: 100,
  spawnDelay: 200,
  maxSpawnDelay: 1_200,
  promiseTimeout: 3_000,
  stopPollInterval: 5,
}

export function accelerate<A extends object, B>(ensure: (options?: A) => B) {
  return (options: A) => ensure(withEnsureTiming(options, timing))
}

export function hasExited(pid: number) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") return true
    throw error
  }
}

export async function waitForExit(pid: number) {
  for (let attempt = 0; attempt < 600; attempt++) {
    if (hasExited(pid)) return
    await Bun.sleep(5)
  }
  throw new Error(`Timed out waiting for process ${pid}`)
}
