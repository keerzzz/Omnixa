import { afterEach, describe, expect, test } from "bun:test"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"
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

  test("R12: rejects concurrent recording.start() before first await without leaking a second capture", async () => {
    const { cdp } = createMockCdp()
    const files = createBrowserFiles(() => ["https://app.local/"])
    await files.ready
    cleanups.push(() => files.dispose())

    let captureCreated = 0
    let activeCaptures = 0
    const recording = createBrowserRecording({
      cdp,
      files,
      source: () => ["https://app.local/"],
      startCapture: async () => {
        captureCreated++
        activeCaptures++
        await new Promise((resolve) => setTimeout(resolve, 20))
        return {
          stop: async () => {
            activeCaptures--
          },
          abort: async () => {
            activeCaptures--
          },
        }
      },
    })

    const [first, second] = await Promise.allSettled([recording.start(), recording.start()])
    expect(first.status).toBe("fulfilled")
    expect(second.status).toBe("rejected")
    expect(captureCreated).toBe(1)

    await recording.dispose()
    expect(activeCaptures).toBe(0)
  })

  test("F02: stop() or dispose() interleaved during pending startCapture never orphans a live capture", async () => {
    const { cdp } = createMockCdp()
    const files = createBrowserFiles(() => ["https://app.local/"])
    await files.ready
    cleanups.push(() => files.dispose())

    // Case A: stop() called while startCapture() is pending joins startup and stops the session cleanly.
    let live = 0
    let stops = 0
    let aborts = 0
    const enteredA = Promise.withResolvers<void>()
    let resolveCaptureA:
      | ((session: { stop: () => Promise<void>; abort: () => Promise<void> }) => void)
      | undefined
    const recordingA = createBrowserRecording({
      cdp,
      files,
      source: () => ["https://app.local/"],
      startCapture: (opts) =>
        new Promise((resolve) => {
          enteredA.resolve()
          resolveCaptureA = (session) => {
            opts.onChunk(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]))
            resolve(session)
          }
        }),
    })
    const startA = recordingA.start()
    await enteredA.promise
    const stopA = recordingA.stop()
    live++
    resolveCaptureA?.({
      stop: async () => {
        stops++
        live--
      },
      abort: async () => {
        aborts++
        live--
      },
    })
    await startA
    const resA = await stopA
    expect(resA.autoStopped).toBe(false)
    expect(recordingA.isRecording()).toBe(false)
    expect(live).toBe(0)
    expect(stops).toBe(1)

    // Case B: dispose() called while startCapture() is pending aborts the late-returning capture.
    const enteredB = Promise.withResolvers<void>()
    let resolveCaptureB:
      | ((session: { stop: () => Promise<void>; abort: () => Promise<void> }) => void)
      | undefined
    const recordingB = createBrowserRecording({
      cdp,
      files,
      source: () => ["https://app.local/"],
      startCapture: () =>
        new Promise((resolve) => {
          enteredB.resolve()
          resolveCaptureB = resolve
        }),
    })
    const startBError = recordingB.start().then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
    )
    await enteredB.promise
    const disposeB = recordingB.dispose()
    live++
    resolveCaptureB?.({
      stop: async () => {
        stops++
        live--
      },
      abort: async () => {
        aborts++
        live--
      },
    })
    const errB = await startBError
    expect(errB?.message).toContain("closed")
    await disposeB
    expect(recordingB.isRecording()).toBe(false)
    expect(live).toBe(0)
    expect(aborts).toBe(1)

    // Case C: dispose() called immediately before open() finishes prevents startCapture() from ever running.
    let captureCCalls = 0
    const recordingC = createBrowserRecording({
      cdp,
      files,
      source: () => ["https://app.local/"],
      startCapture: async () => {
        captureCCalls++
        return { stop: async () => undefined, abort: async () => undefined }
      },
    })
    const startCError = recordingC.start().then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
    )
    await recordingC.dispose()
    const errC = await startCError
    expect(errC?.message).toContain("closed")
    expect(captureCCalls).toBe(0)
  })

  test("R13 & F03: IAB recorder awaits delayed tail Blob.arrayBuffer() and rejects if tail conversion exceeds deadline", async () => {
    const source = await readFile(path.join(import.meta.dir, "recording-iab.ts"), "utf8")
    const match = source.match(/<script>([\s\S]*?)<\/script>/)
    if (!match?.[1]) throw new Error("Expected embedded recorder script in recording-iab.ts")
    const scriptBody = match[1]

    const runScript = (delayMs: number, customSetTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>) => {
      let fakeRecorder:
        | {
            state: string
            ondataavailable?: (ev: { data: { size: number; arrayBuffer: () => Promise<ArrayBuffer> } }) => void
            onstop?: () => void
            start: () => void
            stop: () => void
          }
        | undefined

      const fakeWindow: Record<string, unknown> = {}
      const fakeDocument = {
        getElementById: () => ({
          getContext: () => ({ drawImage: () => undefined }),
          captureStream: () => ({}),
        }),
      }
      class FakeMediaRecorder {
        static isTypeSupported() {
          return true
        }
        state = "inactive"
        ondataavailable?: (ev: { data: { size: number; arrayBuffer: () => Promise<ArrayBuffer> } }) => void
        onstop?: () => void
        constructor() {
          fakeRecorder = this
        }
        start() {
          this.state = "recording"
        }
        stop() {
          this.state = "inactive"
          const tailBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])
          this.ondataavailable?.({
            data: {
              size: tailBytes.byteLength,
              arrayBuffer: () =>
                delayMs < 0
                  ? new Promise<ArrayBuffer>(() => undefined)
                  : new Promise((resolve) => setTimeout(() => resolve(tailBytes.buffer.slice(0)), delayMs)),
            },
          })
          // onstop fires synchronously BEFORE the delayed arrayBuffer() settles.
          this.onstop?.()
        }
      }

      const runner = new Function("window", "document", "MediaRecorder", "setTimeout", scriptBody)
      runner(fakeWindow, fakeDocument, FakeMediaRecorder, customSetTimeout ?? setTimeout)
      const startFn = fakeWindow.__omnixaStart
      const stopFn = fakeWindow.__omnixaStop
      if (typeof startFn !== "function" || typeof stopFn !== "function") {
        throw new Error("Expected recorder start/stop functions on window")
      }
      startFn(500_000)
      expect(fakeRecorder?.state).toBe("recording")
      return (): Promise<unknown> => Promise.resolve(stopFn())
    }

    // 1. Short delay completes within deadline and includes the tail chunk.
    const drained = await runScript(30)()
    expect(Array.isArray(drained)).toBe(true)
    if (!Array.isArray(drained)) throw new Error("Expected array")
    expect(drained).toHaveLength(1)
    expect(Array.from(Buffer.from(String(drained[0]), "base64"))).toEqual([0x1a, 0x45, 0xdf, 0xa3])

    // 2. F03: Tail conversion hanging past deadline MUST reject instead of returning incomplete 0 chunks.
    const fastTimeout = (fn: () => void) => setTimeout(fn, 25)
    await expect(runScript(-1, fastTimeout)()).rejects.toThrow("Timed out waiting for final recording chunk conversion")
  })
})
