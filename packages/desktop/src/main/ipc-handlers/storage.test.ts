import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

const roots: string[] = []

afterEach(() => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))))

describe("Desktop StorageUpdate durable acknowledgement", () => {
  test.each([
    { mode: "insert", rows: [{ name: "closure", key: "intent", value: "complete-intent" }] },
    { mode: "remove", rows: [] },
  ])("$mode is visible to a second SQLite connection when the raw RPC acknowledges it", async (entry) => {
    const root = await mkdtemp(path.join(tmpdir(), "omnixa-storage-ack-"))
    roots.push(root)
    // Electron's native APIs are isolated in the subprocess; the handler, DesktopStorage layer,
    // state store, write-behind writer and RPC transport are the production implementations.
    const child = Bun.spawn(
      [process.execPath, path.join(import.meta.dir, "fixture/storage-rpc.ts"), entry.mode, root],
      { stdout: "pipe", stderr: "pipe" },
    )
    const [output, error, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect({ code, error }).toMatchObject({ code: 0 })
    const line = output.split("\n").find((value) => value.startsWith("STORAGE_RESULT "))
    expect(line).toBeDefined()
    expect(JSON.parse(line!.slice("STORAGE_RESULT ".length))).toEqual({
      exit: { _tag: "Success", value: 1 },
      rows: entry.rows,
    })
  })

  test("a real SQLite write failure rejects the raw RPC and the exact intent survives a successful retry", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "omnixa-storage-ack-"))
    roots.push(root)
    const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "fixture/storage-rpc.ts"), "failure", root], {
      stdout: "pipe",
      stderr: "pipe",
    })
    const [output, error, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect({ code, error }).toMatchObject({ code: 0 })
    const line = output.split("\n").find((value) => value.startsWith("STORAGE_RESULT "))
    expect(line).toBeDefined()
    expect(JSON.parse(line!.slice("STORAGE_RESULT ".length))).toMatchObject({
      exit: { _tag: "Failure" },
      queued: "complete-intent",
      rows: [],
      retry: { _tag: "Success", value: 2 },
      retriedRows: [{ name: "closure", key: "intent", value: "complete-intent" }],
    })
  })

  test.each(["before-quit", "session-end"] as const)(
    "%s flushes drafts after a state write failure and retries the pending intent",
    async (boundary) => {
      const root = await mkdtemp(path.join(tmpdir(), "omnixa-storage-lifecycle-"))
      roots.push(root)
      const child = Bun.spawn(
        [process.execPath, path.join(import.meta.dir, "fixture/storage-rpc.ts"), boundary, root],
        { stdout: "pipe", stderr: "pipe" },
      )
      const [output, error, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect({ code, error }).toMatchObject({ code: 0 })
      const line = output.split("\n").find((value) => value.startsWith("STORAGE_RESULT "))
      expect(line).toBeDefined()
      expect(JSON.parse(line!.slice("STORAGE_RESULT ".length))).toEqual({
        rows: [],
        drafts: [{ key: "closure", value: "complete-draft" }],
        retriedRows: [{ name: "closure", key: "intent", value: "complete-intent" }],
      })
    },
  )

  test("a successful raw StorageItems read after a rejected update exposes only SQLite-committed values", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "omnixa-storage-read-ack-"))
    roots.push(root)
    const child = Bun.spawn(
      [process.execPath, path.join(import.meta.dir, "fixture/storage-rpc.ts"), "read-failure", root],
      { stdout: "pipe", stderr: "pipe" },
    )
    const [output, error, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect({ code, error }).toMatchObject({ code: 0 })
    const line = output.split("\n").find((value) => value.startsWith("STORAGE_RESULT "))
    expect(line).toBeDefined()
    const result = JSON.parse(line!.slice("STORAGE_RESULT ".length))
    expect(result).toMatchObject({ update: { _tag: "Failure" }, queued: "complete-intent", rows: [] })
    expect(["Success", "Failure"]).toContain(result.read._tag)
    if (result.read._tag === "Success") {
      expect(result.read.value.items).toEqual(
        Object.fromEntries(result.rows.map((row: { key: string; value: string }) => [row.key, row.value])),
      )
    }
  })
})
