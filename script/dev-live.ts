import path from "node:path"

const args = process.argv.slice(2)
if (args.length > 1) fail("Usage: bun run dev:live [directory]")

const server = (
  await installed(["service", "status"]).catch(() =>
    fail("Could not discover the installed Omnixa background server. Check that omnixa is on PATH."),
  )
).trim()
if (!server || server === "stopped")
  fail("No running Omnixa background server. Start it with omnixa service start, then retry.")

const password = await installed(["service", "get", "password"]).catch(() =>
  fail("Could not read the installed server credential. Check omnixa service status and retry."),
)
const child = Bun.spawn(
  [
    process.execPath,
    "--preload",
    path.resolve(import.meta.dir, "../packages/cli/dev/preload.ts"),
    path.resolve(import.meta.dir, "../packages/cli/src/index.ts"),
    "--server",
    server,
    ...(args[0] === undefined ? [] : [path.resolve(process.cwd(), args[0])]),
  ],
  {
    cwd: process.cwd(),
    env: { ...process.env, OMNIXA_PASSWORD: password, OMNIXA_TUI_CHANNEL: "dev" },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  },
)
const interrupt = () => child.kill("SIGINT")
const terminate = () => child.kill("SIGTERM")
process.on("SIGINT", interrupt)
process.on("SIGTERM", terminate)
process.exitCode = await child.exited
process.off("SIGINT", interrupt)
process.off("SIGTERM", terminate)

async function installed(args: string[]) {
  const command = Bun.spawn(["omnixa", ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  const [code, output] = await Promise.all([
    command.exited,
    new Response(command.stdout).text(),
    new Response(command.stderr).text(),
  ])
  if (code !== 0) throw new Error("Installed Omnixa command failed")
  return output.replace(/\r?\n$/, "")
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}
