import { expect, test } from "bun:test"
import { chmod, mkdir, stat } from "node:fs/promises"
import path from "node:path"
import { createEventStream, createFetch, json } from "../../tui/test/fixture/tui-client"
import { isolatedEnv } from "./fixture/environment"
import { tmpdir } from "./fixture/tmpdir"

const root = path.resolve(import.meta.dir, "../../..")

async function installed(home: string) {
  const bin = path.join(home, "bin")
  await mkdir(bin)
  await Bun.write(
    path.join(bin, "omnixa"),
    [
      "#!/bin/sh",
      `printf '%s\n' "$*" >> "$DEV_LIVE_CALLS"`,
      `if [ "$*" = "service status" ]; then printf '%s\n' "$DEV_LIVE_SERVER"; exit 0; fi`,
      `if [ "$*" = "service get password" ]; then printf '%s\n' "$DEV_LIVE_SECRET"; exit "\${DEV_LIVE_CREDENTIAL_EXIT:-0}"; fi`,
      "exit 99",
    ].join("\n"),
  )
  await chmod(path.join(bin, "omnixa"), 0o755)
  return { bin, calls: path.join(home, "installed-calls.txt") }
}

test.skipIf(process.platform === "win32")(
  "dev:live discovers the elected server and stops before credential lookup when unavailable",
  async () => {
    await using home = await tmpdir()
    const fake = await installed(home.path)
    const child = Bun.spawn([process.execPath, "run", "dev:live"], {
      cwd: root,
      env: isolatedEnv(home.path, {
        PATH: `${fake.bin}:${process.env.PATH}`,
        DEV_LIVE_CALLS: fake.calls,
        DEV_LIVE_SERVER: "stopped",
      }),
      stdout: "pipe",
      stderr: "pipe",
    })
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(code).toBe(1)
    expect(stdout + stderr).toContain("No running Omnixa background server")
    expect(await Bun.file(fake.calls).text()).toBe("service status\n")
  },
)

test.skipIf(process.platform === "win32")(
  "dev:live keeps credential lookup failures private and does not start the source client",
  async () => {
    await using home = await tmpdir()
    const fake = await installed(home.path)
    const child = Bun.spawn([process.execPath, "run", "dev:live"], {
      cwd: root,
      env: isolatedEnv(home.path, {
        PATH: `${fake.bin}:${process.env.PATH}`,
        DEV_LIVE_CALLS: fake.calls,
        DEV_LIVE_SERVER: "http://127.0.0.1:4196",
        DEV_LIVE_SECRET: "private-fixture-secret",
        DEV_LIVE_CREDENTIAL_EXIT: "1",
      }),
      stdout: "pipe",
      stderr: "pipe",
    })
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(code).toBe(1)
    expect(stdout + stderr).toContain("Could not read the installed server credential")
    expect(stdout + stderr).not.toContain("private-fixture-secret")
    expect(await Bun.file(fake.calls).text()).toBe("service status\nservice get password\n")
  },
)

test.skipIf(process.platform === "win32")(
  "dev:live authenticates the real source TUI, passes the directory and story, and uses dev storage",
  async () => {
    await using home = await tmpdir()
    const fake = await installed(home.path)
    const project = path.join(home.path, "project")
    await mkdir(project)
    const headers: { path: string; auth: string | null; capability: string | null; directory: string | null }[] = []
    const events = createEventStream()
    const calls = createFetch((url, request) => {
      headers.push({
        path: url.pathname,
        auth: request.headers.get("authorization"),
        capability: request.headers.get("x-omnixa-capabilities"),
        directory: url.searchParams.get("location[directory]"),
      })
      if (url.pathname === "/api/fs/list")
        return json({
          location: { directory: project, project: { id: "proj_dev_live", directory: project, canonical: project } },
          data: [],
        })
      return undefined
    }, events)
    const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: (request) => calls.fetch(request) })
    const rendered = Promise.withResolvers<void>()
    let output = ""
    const child = Bun.spawn([process.execPath, "run", "dev:live", project], {
      cwd: root,
      env: isolatedEnv(home.path, {
        PATH: `${fake.bin}:${process.env.PATH}`,
        TERM: "xterm-256color",
        OMNIXA_STORY: "1",
        DEV_LIVE_CALLS: fake.calls,
        DEV_LIVE_SERVER: server.url.toString(),
        DEV_LIVE_SECRET: "private-fixture-secret",
      }),
      terminal: {
        cols: 100,
        rows: 30,
        data(_terminal, bytes) {
          output += new TextDecoder().decode(bytes)
          if (output.includes("Link clicks")) rendered.resolve()
        },
      },
    })
    void child.exited.then((code) =>
      rendered.reject(new Error(`Development TUI exited before story rendering (${code}): ${output}`)),
    )
    try {
      await rendered.promise
      expect(headers.find((item) => item.path === "/api/info")).toBeDefined()
      expect(headers.find((item) => item.path === "/api/fs/list")).toMatchObject({
        directory: project,
        capability: "product-mode-custom-v1",
      })
      expect(headers.every((item) => item.auth === `Basic ${btoa("omnixa:private-fixture-secret")}`)).toBe(true)
      // The initial health probe is product-neutral; every TUI request declares its Custom capability.
      expect(
        headers
          .filter((item) => item.path !== "/api/info")
          .every((item) => item.capability === "product-mode-custom-v1"),
      ).toBe(true)
      expect(await Bun.file(fake.calls).text()).toBe("service status\nservice get password\n")
      expect(output).not.toContain("private-fixture-secret")
      expect((await stat(path.join(home.path, "state", "omnixa", "dev", "tui"))).isDirectory()).toBe(true)
    } finally {
      child.kill("SIGTERM")
      await child.exited
      child.terminal?.close()
      await server.stop(true)
    }
  },
)
