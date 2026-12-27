import { expect, test } from "bun:test"
import { Omnixa } from "@omnixa/client/promise"
import { managementReadProof } from "@omnixa/plugin/package-grant"
import { packagePilot } from "@omnixa/plugin/package-pilot"
import { LocalPackage } from "@omnixa/schema/local-package"
import { Schema } from "effect"
import { spawn } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Readable } from "node:stream"
import { text } from "node:stream/consumers"
import { isolatedEnv } from "./fixture/environment"

test("pilot fd3 identifies one launch for package writes and independent management reads", async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "omnixa-pilot-")))
  try {
    const env = {
      PATH: process.env.PATH,
      OMNIXA_PACKAGE_PILOT: root,
      OMNIXA_DISABLE_MODELS_FETCH: "true",
      OMNIXA_DISABLE_EMBEDDED_WEB_UI: "true",
      OMNIXA_DISABLE_FILEWATCHER: "true",
      HOME: path.join(root, "home"),
      XDG_CONFIG_HOME: path.join(root, "config"),
      XDG_DATA_HOME: path.join(root, "data"),
      XDG_STATE_HOME: path.join(root, "state"),
      XDG_CACHE_HOME: path.join(root, "cache"),
      TMPDIR: path.join(root, "tmp"),
    }
    for (const dir of [
      "home",
      "config",
      "data",
      "state",
      "cache",
      "tmp",
      "projects/a",
      "projects/b",
      "desktop",
      "session",
    ]) {
      await fs.mkdir(path.join(root, dir), { recursive: true })
    }
    const pilot = packagePilot(env)
    if (!pilot) throw new Error("missing pilot")
    const child = spawn(
      process.execPath,
      ["src/index.ts", "serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"],
      {
        cwd: path.join(import.meta.dir, ".."),
        env,
        stdio: ["pipe", "ignore", "ignore", "pipe"],
        timeout: 20_000,
      },
    )
    const exited = new Promise((resolve) => child.once("close", resolve))
    try {
      const pipe = child.stdio[3]
      if (!(pipe instanceof Readable)) throw new Error("missing private pipe")
      const grant = Schema.decodeUnknownSync(
        Schema.fromJsonString(
          Schema.Struct({
            ...LocalPackage.Connection.fields,
            key: Schema.String,
            managementRead: Schema.Struct({
              instance: Schema.String,
              key: Schema.String,
              directories: Schema.Array(Schema.String),
            }),
          }),
        ),
      )(await text(pipe))
      expect(grant.managementRead.instance).toBe(grant.instance)
      expect(grant.managementRead.directories).toEqual(pilot.directories)
      expect(grant.managementRead.key === grant.key).toBe(false)
      const input = { instance: grant.instance, directory: pilot.directories[0] }
      const binding = await Omnixa.make({ baseUrl: grant.server }).server.localPackageBinding(input, {
        headers: { "x-omnixa-management-proof": managementReadProof(grant.managementRead.key, input) },
      })
      expect(binding.instance).toBe(grant.instance)
      expect(binding.location.directory).toBe(input.directory)
    } finally {
      child.stdin?.end()
      await exited
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test("standalone server exits when its owner is killed", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "omnixa-cli-standalone-"))
  const owner = Bun.spawn([process.execPath, path.join(import.meta.dir, "fixture/standalone-owner.ts")], {
    cwd: path.join(import.meta.dir, ".."),
    env: isolatedEnv(root, { OMNIXA_SERVER_USERNAME: "custom" }),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  const line = await Promise.race([
    readLine(owner.stdout, "STANDALONE_READY "),
    Bun.sleep(10_000).then(() => undefined),
  ])
  const [, rawPID, url, status] = line?.split(" ") ?? []
  const pid = Number(rawPID)

  try {
    expect(pid).toBeGreaterThan(0)
    expect(url).toStartWith("http://127.0.0.1:")
    expect(status).toBe("200")
    expect(running(pid)).toBe(true)

    owner.kill("SIGKILL")
    await owner.exited

    expect(await waitForExit(pid)).toBe(true)
  } finally {
    owner.kill("SIGKILL")
    await owner.exited
    if (running(pid)) process.kill(pid, "SIGKILL")
    await fs.rm(root, { recursive: true, force: true })
  }
})

async function readLine(stream: ReadableStream<Uint8Array>, prefix: string) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  const chunks: string[] = []
  while (true) {
    const result = await reader.read()
    if (result.done) break
    chunks.push(decoder.decode(result.value, { stream: true }))
    const output = chunks.join("")
    const line = output.split("\n").find((line) => line.startsWith(prefix))
    if (line) {
      reader.releaseLock()
      return line
    }
  }
  reader.releaseLock()
  return (chunks.join("") + decoder.decode()).split("\n").find((line) => line.startsWith(prefix))
}

async function waitForExit(pid: number, attempts = 100): Promise<boolean> {
  if (!running(pid)) return true
  if (attempts === 0) return false
  await Bun.sleep(50)
  return waitForExit(pid, attempts - 1)
}

function running(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
