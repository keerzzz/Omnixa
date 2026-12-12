import { afterEach, describe, expect, test } from "bun:test"
import { stat } from "node:fs/promises"
import { Browser } from "@omnixa/plugin-browser/rpc"
import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping.js"
import { createCdpEventHub, type CdpTransport } from "./cdp-core"
import { BrowserCodeError, browserFailure } from "./errors"
import { createBrowserFiles } from "./files"
import { createBrowserRecording, type RecordingCaptureStart } from "./recording"

function createMockCdp() {
  const events = createCdpEventHub()
  const cdp: CdpTransport = {
    async send<Method extends keyof ProtocolMapping.Commands>(): Promise<
      ProtocolMapping.Commands[Method]["returnType"]
    > {
      return {} as ProtocolMapping.Commands[Method]["returnType"]
    },
    on<Method extends keyof ProtocolMapping.Events>(
      method: Method,
      callback: (params: ProtocolMapping.Events[Method][0], sessionID?: string) => void,
    ) {
      return events.on(method, callback)
    },
  }
  const emit = (method: string, params: unknown) => {
    events.emit(method, params, undefined)
  }
  return { cdp, emit }
}

async function exists(filePath: string) {
  try {
    await stat(filePath)
    return true
  } catch {
    return false
  }
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn?.().catch(() => undefined)
  }
})

describe("Bounded 5 MiB IAB .webm recording lifecycle", () => {
  test("saves bounded .webm <= 5 MiB via BrowserFiles and tracks navigated resources", async () => {
    const { cdp, emit } = createMockCdp()
    const files = createBrowserFiles(() => ["https://app.local/start"])
    await files.ready
    cleanups.push(() => files.dispose())

    let captureOptions: RecordingCaptureStart | undefined
    let stopCalls = 0
    const recording = createBrowserRecording({
      cdp,
      files,
      source: () => ["https://app.local/start"],
      startCapture: async (opts) => {
        captureOptions = opts
        return {
          stop: async () => {
            stopCalls++
            opts.onChunk(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02]))
          },
          abort: async () => undefined,
        }
      },
    })
    cleanups.push(() => recording.dispose())

    await recording.start({ durationMs: 5_000, videoBitsPerSecond: 400_000 })
    expect(captureOptions?.videoBitsPerSecond).toBe(400_000)
    expect(recording.isRecording()).toBe(true)

    // Concurrent start is rejected while recording is active.
    await expect(recording.start()).rejects.toThrow("already active")

    emit("Page.frameNavigated", { frame: { id: "f1", url: "https://app.local/next" } })
    expect(recording.target().resources).toEqual(["https://app.local/next", "https://app.local/start"])

    captureOptions?.onChunk(new Uint8Array([0x00, 0x01, 0x02, 0x03]))
    const result = await recording.stop()
    expect(stopCalls).toBe(1)
    expect(result.autoStopped).toBe(false)
    expect(recording.isRecording()).toBe(false)

    const transferred = await files.transfer(result.id)
    expect(transferred.mime).toBe("video/webm")
    expect(transferred.name).toBe("recording.webm")
    expect(Array.from(transferred.data)).toEqual([0x00, 0x01, 0x02, 0x03, 0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02])
  })

  test("auto-stops, deletes partial temp file, and returns diagnosable recording_limit_exceeded above 5 MiB", async () => {
    const { cdp } = createMockCdp()
    const files = createBrowserFiles(() => ["https://app.local/"])
    await files.ready
    cleanups.push(() => files.dispose())

    let captureOptions: RecordingCaptureStart | undefined
    let abortCalls = 0
    const recording = createBrowserRecording({
      cdp,
      files,
      source: () => ["https://app.local/"],
      startCapture: async (opts) => {
        captureOptions = opts
        return {
          stop: async () => undefined,
          abort: async () => {
            abortCalls++
          },
        }
      },
    })
    cleanups.push(() => recording.dispose())

    await recording.start()
    const listedBefore = files.list()
    expect(listedBefore).toHaveLength(1)
    const activeEntry = listedBefore[0]
    if (!activeEntry) throw new Error("Expected pending recording entry")

    // Emit 3 MiB (under ceiling), then 3 MiB (pushes past Browser.MAX_FILE_BYTES = 5 MiB).
    captureOptions?.onChunk(new Uint8Array(3 * 1024 * 1024))
    captureOptions?.onChunk(new Uint8Array(3 * 1024 * 1024))

    let caught: unknown
    try {
      await recording.stop()
    } catch (error) {
      caught = error
    }

    expect(abortCalls).toBe(1)
    expect(caught).toBeInstanceOf(BrowserCodeError)
    const tabID = Browser.TabID.make(`tab_${crypto.randomUUID()}`)
    expect(browserFailure({ type: "recording.stop", tabID }, caught).code).toBe("recording_limit_exceeded")

    // Entry is failed and partial oversized file was deleted from disk.
    expect(files.list().find((item) => item.id === activeEntry.id)?.state).toBe("failed")
    expect(await exists(`${files.directory}/${activeEntry.id}/recording.webm`)).toBe(false)

    // Subsequent shorter recording can start cleanly.
    await recording.start()
    captureOptions?.onChunk(new Uint8Array([1, 2, 3]))
    const next = await recording.stop()
    expect((await files.transfer(next.id)).data.byteLength).toBe(3)
  })

  test("auto-stops at duration ceiling and returns autoStopped=true on stop", async () => {
    const { cdp } = createMockCdp()
    const files = createBrowserFiles(() => ["https://app.local/"])
    await files.ready
    cleanups.push(() => files.dispose())

    let stopCalls = 0
    const recording = createBrowserRecording({
      cdp,
      files,
      source: () => ["https://app.local/"],
      startCapture: async (opts) => ({
        stop: async () => {
          stopCalls++
          opts.onChunk(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]))
        },
        abort: async () => undefined,
      }),
    })
    cleanups.push(() => recording.dispose())

    await recording.start({ durationMs: 1_000 })
    await new Promise((resolve) => setTimeout(resolve, 1_150))
    expect(stopCalls).toBe(1)

    const result = await recording.stop()
    expect(result.autoStopped).toBe(true)
    expect((await files.transfer(result.id)).data.byteLength).toBe(4)
  })

  test("cleans up capture handle and partial temp file on AbortSignal cancel and tab dispose", async () => {
    const { cdp } = createMockCdp()
    const files = createBrowserFiles(() => ["https://app.local/"])
    await files.ready
    cleanups.push(() => files.dispose())

    let abortCalls = 0
    let captureOptions: RecordingCaptureStart | undefined
    const recording = createBrowserRecording({
      cdp,
      files,
      source: () => ["https://app.local/"],
      startCapture: async (opts) => {
        captureOptions = opts
        return {
          stop: async () => new Promise<void>(() => undefined),
          abort: async () => {
            abortCalls++
          },
        }
      },
    })

    // 1. AbortSignal cancellation during stop() aborts capture and deletes partial temp file.
    await recording.start()
    const firstEntry = files.list()[0]
    if (!firstEntry) throw new Error("Expected first recording entry")
    captureOptions?.onChunk(new Uint8Array([9, 8, 7]))
    const controller = new AbortController()
    const stopping = recording.stop(controller.signal)
    setTimeout(() => controller.abort(), 20)
    await expect(stopping).rejects.toThrow("cancelled")
    expect(abortCalls).toBe(1)
    expect(await exists(`${files.directory}/${firstEntry.id}/recording.webm`)).toBe(false)

    // 2. Tab dispose() mid-recording aborts capture, deletes partial file, and blocks future starts.
    await recording.start()
    const secondEntry = files.list().at(-1)
    if (!secondEntry) throw new Error("Expected second recording entry")
    captureOptions?.onChunk(new Uint8Array([4, 5, 6]))
    await recording.dispose()
    expect(abortCalls).toBe(2)
    expect(await exists(`${files.directory}/${secondEntry.id}/recording.webm`)).toBe(false)
    await expect(recording.start()).rejects.toThrow("closed")
  })
})
