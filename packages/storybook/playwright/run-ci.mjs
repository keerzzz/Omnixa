import { setTimeout } from "node:timers/promises"

const port = Number(process.env.PLAYWRIGHT_STORYBOOK_PORT ?? 6006)
const url = `http://127.0.0.1:${port}`
const suites = ["packages/session-ui", "packages/app"]
const extraArgs = process.argv.slice(2)

const server = Bun.spawn(
  [
    process.execPath,
    "run",
    "--cwd",
    "packages/storybook",
    "storybook",
    "--",
    "--port",
    String(port),
    "--ci",
    "--no-open",
  ],
  {
    stdout: "inherit",
    stderr: "inherit",
  },
)

function stopServer() {
  if (server.exitCode !== null) return
  if (process.platform === "win32") {
    Bun.spawnSync(["taskkill", "/PID", String(server.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" })
    return
  }
  server.kill("SIGTERM")
}

async function waitForServer(timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`Storybook exited before becoming ready (code ${server.exitCode})`)
    }
    const ok = await fetch(url)
      .then((response) => response.ok)
      .catch(() => false)
    if (ok) return
    await setTimeout(250)
  }
  throw new Error(`Timed out waiting for Storybook at ${url}`)
}

let exitCode = 0
try {
  await waitForServer()
  for (const suite of suites) {
    const run = Bun.spawn([process.execPath, "--cwd", suite, "test:components", ...extraArgs], {
      stdout: "inherit",
      stderr: "inherit",
      env: { ...process.env, PLAYWRIGHT_STORYBOOK_URL: url },
    })
    const code = await run.exited
    if (code !== 0 && exitCode === 0) exitCode = code
  }
} finally {
  stopServer()
  await server.exited.catch(() => undefined)
}

process.exit(exitCode)
