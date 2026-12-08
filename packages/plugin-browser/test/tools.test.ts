import { expect, test } from "bun:test"
import { mkdtemp, open, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { Effect } from "effect"
import { Browser } from "../src/rpc.js"
import { BrowserFiles } from "../src/files.js"
import { BrowserTools } from "../src/tools.js"

const tabID = Browser.TabID.make(`tab_${crypto.randomUUID()}`)
const navigate = (url: string) => BrowserTools.normalizeAction({ type: "navigate", tabID, url })

test("URL normalization rejects filesystem paths instead of treating them as hostnames", () => {
  for (const path of ["/tmp/page.html", "./page.html", "../page.html", "C:\\Users\\me\\page.html", "D:/page.html"])
    expect(() => navigate(path)).toThrow("Unsupported browser URL")
  expect(navigate("example.com/docs")).toEqual({ type: "navigate", tabID, url: "https://example.com/docs" })
  expect(navigate("localhost:8000")).toEqual({ type: "navigate", tabID, url: "http://localhost:8000/" })
  expect(BrowserTools.normalizeAction({ type: "tabs.open" })).toEqual({ type: "tabs.open" })
  expect(BrowserTools.normalizeAction({ type: "tabs.open", url: " " })).toEqual({
    type: "tabs.open",
    url: "about:blank",
  })
})

test("URL normalization fails fast when percent-encoding exceeds the command bound", () => {
  const input = `https://example.com/${"é".repeat(400)}`
  expect(input.length).toBeLessThan(2_048)
  expect(new URL(input).href.length).toBeGreaterThan(2_048)
  expect(() => navigate(input)).toThrow()
})

test("saved capture names never escape their directory or name a Windows device", async () => {
  const file = (name: string) => ({
    id: Browser.FileID.make(`file_${crypto.randomUUID()}`),
    name,
    mime: "text/plain",
    data: new TextEncoder().encode(name),
  })
  const saved = await Effect.runPromise(
    BrowserFiles.save([file(".."), file("."), file("CON.txt"), file("lpt1"), file("report.html")]),
  )
  try {
    expect(saved.map((entry) => basename(entry.path))).toEqual([
      "capture",
      "capture",
      "capture",
      "capture",
      "report.html",
    ])
    expect(saved.map((entry) => entry.name)).toEqual(["..", ".", "CON.txt", "lpt1", "report.html"])
    expect(await Bun.file(saved[0]!.path).text()).toBe("..")
  } finally {
    await rm(dirname(dirname(saved[0]!.path)), { recursive: true, force: true })
  }
})

test("readBounded stops reading immediately after exceeding maxBytes on a real file handle", async () => {
  const dir = await mkdtemp(join(tmpdir(), "browser-files-bounded-"))
  const filePath = join(dir, "large.bin")
  await Bun.write(filePath, new Uint8Array(256 * 1024).fill(0x61))
  const handle = await open(filePath, "r")
  try {
    expect(await BrowserFiles.readBounded(handle, 16)).toBeUndefined()
    // Next byte read proves the file descriptor stopped at byte 17 instead of reading the full 256 KiB.
    const probe = new Uint8Array(1)
    const { bytesRead } = await handle.read(probe, 0, 1, null)
    expect(bytesRead).toBe(1)
    expect(probe[0]).toBe(0x61)
  } finally {
    await handle.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test("BrowserFiles.read enforces exact 5 MiB total limit while preserving server-local paths outside workspace", async () => {
  const workspaceDir = await mkdtemp(join(tmpdir(), "browser-files-ws-"))
  const externalDir = await mkdtemp(join(tmpdir(), "browser-files-ext-"))
  try {
    const half = Browser.MAX_FILE_BYTES / 2
    const fileA = join(workspaceDir, "a.bin")
    const fileB = join(externalDir, "b.bin")
    const fileExtra = join(workspaceDir, "extra.bin")
    await Bun.write(fileA, new Uint8Array(half).fill(1))
    await Bun.write(fileB, new Uint8Array(half).fill(2))
    await Bun.write(fileExtra, new Uint8Array(1).fill(3))

    const exact = await Effect.runPromise(BrowserFiles.read(["a.bin", fileB], workspaceDir))
    expect(exact.map((entry) => entry.data.byteLength)).toEqual([half, half])
    expect(exact[1].name).toBe("b.bin")

    await expect(Effect.runPromise(BrowserFiles.read(["a.bin", fileB, "extra.bin"], workspaceDir))).rejects.toThrow(
      "exceed 5 MiB in total",
    )
  } finally {
    await rm(workspaceDir, { recursive: true, force: true })
    await rm(externalDir, { recursive: true, force: true })
  }
})
