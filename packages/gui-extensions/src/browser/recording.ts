// Zero-Electron bounded 5 MiB .webm recording controller for IAB tabs.
// Enforces the MAX_FILE_BYTES (5 MiB) ceiling, bounded default duration (30s) and low bitrate (500 kbps),
// automatic overflow stop with partial-file deletion and diagnosable `recording_limit_exceeded` error,
// plus deterministic cleanup on AbortSignal cancellation and tab disposal.

import { open, rm, type FileHandle } from "node:fs/promises"
import { Browser } from "@omnixa/plugin-browser/rpc"
import { abortError, type CdpTransport } from "./cdp-core"
import { BrowserCodeError } from "./errors"
import type { BrowserFiles } from "./files"

export const DEFAULT_RECORDING_DURATION_MS = 30_000
export const MAX_RECORDING_DURATION_MS = 30_000
export const DEFAULT_VIDEO_BITRATE = 500_000

export interface RecordingCaptureStart {
  readonly videoBitsPerSecond: number
  readonly onChunk: (chunk: Uint8Array) => void
  readonly onError: (error: unknown) => void
}

export interface RecordingCaptureSession {
  readonly stop: () => Promise<void>
  readonly abort: () => Promise<void>
}

export type RecordingCaptureStarter = (input: RecordingCaptureStart) => Promise<RecordingCaptureSession>

export interface RecordingResult {
  readonly id: Browser.FileID
  readonly durationMs: number
  readonly autoStopped: boolean
}

interface ActiveRecording {
  readonly id: string
  readonly file: ReturnType<BrowserFiles["add"]>
  readonly started: number
  readonly maxBytes: number
  readonly resources: Set<string>
  handle?: FileHandle
  session?: RecordingCaptureSession
  timer?: ReturnType<typeof setTimeout>
  bytes: number
  writeChain: Promise<void>
  failed?: Error
  starting?: Promise<void>
  aborting?: Promise<void>
  finalizing?: Promise<RecordingResult>
  aborted: boolean
  completed: boolean
}

export type BrowserRecording = ReturnType<typeof createBrowserRecording>

export function createBrowserRecording(input: {
  readonly cdp: CdpTransport
  readonly files: BrowserFiles
  readonly source: () => readonly string[]
  readonly startCapture: RecordingCaptureStarter
  readonly maxBytes?: number
}) {
  let active: ActiveRecording | undefined
  let disposed = false

  const offNav = input.cdp.on("Page.frameNavigated", ({ frame }) => {
    if (active && !active.completed && !active.aborted) active.resources.add(frame.url)
  })

  const closeAndDeletePartial = async (rec: ActiveRecording) => {
    await rec.writeChain.catch(() => undefined)
    const handle = rec.handle
    rec.handle = undefined
    if (handle) await handle.close().catch(() => undefined)
    rec.file.state = "failed"
    rec.file.bytes = 0
    await rm(rec.file.path, { force: true }).catch(() => undefined)
  }

  const abortRecording = (rec: ActiveRecording, error: Error): Promise<void> => {
    rec.failed ??= error
    if (rec.aborting) return rec.aborting
    rec.aborted = true
    rec.aborting = (async () => {
      clearTimeout(rec.timer)
      rec.timer = undefined
      if (rec.starting) await rec.starting.catch(() => undefined)
      const session = rec.session
      rec.session = undefined
      if (session) await session.abort().catch(() => undefined)
      await closeAndDeletePartial(rec)
    })()
    return rec.aborting
  }

  const finalize = (rec: ActiveRecording, autoStopped: boolean): Promise<RecordingResult> => {
    if (rec.finalizing) return rec.finalizing
    rec.finalizing = (async () => {
      // If stop() was called while startCapture() is still in flight, join the same startup
      // lifecycle first so we never orphan a late-returning capture session.
      if (rec.starting) {
        await rec.starting.catch(() => undefined)
      }
      clearTimeout(rec.timer)
      rec.timer = undefined

      if (rec.failed) {
        await abortRecording(rec, rec.failed)
        throw rec.failed
      }

      const session = rec.session
      if (session) {
        try {
          await session.stop()
          if (rec.session === session) rec.session = undefined
        } catch (error) {
          const failure = error instanceof Error ? error : new Error(String(error))
          await abortRecording(rec, failure)
          throw failure
        }
      }

      await rec.writeChain.catch(() => undefined)

      if (rec.failed || rec.aborted) {
        const failure = rec.failed ?? new Error("Video recording was cancelled.")
        await abortRecording(rec, failure)
        throw failure
      }

      const handle = rec.handle
      rec.handle = undefined
      if (handle) await handle.close().catch(() => undefined)

      if (rec.bytes <= 0) {
        rec.file.state = "failed"
        await rm(rec.file.path, { force: true }).catch(() => undefined)
        throw new Error(
          "Video recording produced no frames before stopping. Keep the IAB tab visible during capture and ensure content renders before calling browser.recording.stop.",
        )
      }

      rec.file.bytes = rec.bytes
      rec.file.state = "completed"
      rec.completed = true
      return {
        id: rec.file.id,
        durationMs: Math.max(0, Math.round(performance.now() - rec.started)),
        autoStopped,
      }
    })()
    return rec.finalizing
  }

  return {
    target(): Browser.Target {
      return {
        resources: [...(active?.resources ?? [])].sort(),
        key: active?.id ?? "",
      }
    },
    isRecording() {
      return Boolean(active && !active.completed && !active.aborted)
    },
    async start(
      options: { readonly durationMs?: number; readonly videoBitsPerSecond?: number } = {},
      signal?: AbortSignal,
    ) {
      if (disposed) throw new Error("Browser tab was closed before video recording could start.")
      if (signal) abortError(signal)
      if (active)
        throw new Error(
          "A video recording is already active or awaiting collection in this tab. Call browser.recording.stop({tabID}) before starting another.",
        )

      const durationMs = Math.min(
        MAX_RECORDING_DURATION_MS,
        Math.max(1_000, options.durationMs ?? DEFAULT_RECORDING_DURATION_MS),
      )
      const videoBitsPerSecond = options.videoBitsPerSecond ?? DEFAULT_VIDEO_BITRATE
      const maxBytes = Math.min(Browser.MAX_FILE_BYTES, input.maxBytes ?? Browser.MAX_FILE_BYTES)
      const resources = new Set(input.source())
      const file = input.files.add("recording.webm", "video/webm", [...resources])

      // Synchronously claim `active` BEFORE any `await` so concurrent `start()` calls are rejected deterministically.
      const rec: ActiveRecording = {
        id: crypto.randomUUID(),
        file,
        started: performance.now(),
        maxBytes,
        resources,
        bytes: 0,
        writeChain: Promise.resolve(),
        aborted: false,
        completed: false,
      }
      active = rec

      const onChunk = (chunk: Uint8Array) => {
        if (rec.aborted || rec.failed || rec.completed || chunk.byteLength === 0) return
        if (rec.bytes + chunk.byteLength > rec.maxBytes) {
          const limitError = new BrowserCodeError(
            "recording_limit_exceeded",
            `Video recording exceeded the ${rec.maxBytes} byte transfer limit and was automatically stopped and discarded. Use a shorter durationMs or lower videoBitsPerSecond; do not repeat the same capture unchanged.`,
          )
          void abortRecording(rec, limitError)
          return
        }
        rec.bytes += chunk.byteLength
        const copy = Buffer.from(chunk)
        rec.writeChain = rec.writeChain.then(async () => {
          if (rec.aborted || rec.failed || !rec.handle) return
          await rec.handle.write(copy)
        })
      }

      const onError = (error: unknown) => {
        const failure = error instanceof Error ? error : new Error(String(error))
        void abortRecording(rec, failure)
      }

      const startup = (async () => {
        try {
          rec.handle = await open(file.path, "w", 0o600)
          if (disposed || signal?.aborted || rec.aborted || active !== rec) {
            const cancelReason =
              rec.failed ??
              (signal?.aborted
                ? new Error(
                    "Browser operation was cancelled. Inspect the tab before deciding to repeat an action; cancellation does not undo changes already made.",
                  )
                : new Error("Browser tab was closed while starting video recording."))
            rec.aborted = true
            rec.failed ??= cancelReason
            await closeAndDeletePartial(rec)
            if (active === rec) active = undefined
            throw cancelReason
          }
          const session = await input.startCapture({ videoBitsPerSecond, onChunk, onError })
          if (disposed || signal?.aborted || rec.aborted || active !== rec) {
            await session.abort().catch(() => undefined)
            const cancelReason =
              rec.failed ??
              (signal?.aborted
                ? new Error(
                    "Browser operation was cancelled. Inspect the tab before deciding to repeat an action; cancellation does not undo changes already made.",
                  )
                : new Error("Browser tab was closed while starting video recording."))
            rec.aborted = true
            rec.failed ??= cancelReason
            await closeAndDeletePartial(rec)
            if (active === rec) active = undefined
            throw cancelReason
          }
          rec.session = session
          if (!rec.finalizing) {
            rec.timer = setTimeout(() => {
              void finalize(rec, true).catch(() => undefined)
            }, durationMs)
          }
        } catch (error) {
          const failure = error instanceof Error ? error : new Error(String(error))
          rec.aborted = true
          rec.failed ??= failure
          await closeAndDeletePartial(rec)
          if (active === rec) active = undefined
          throw failure
        }
      })()
      rec.starting = startup
      await startup
    },
    async stop(signal?: AbortSignal): Promise<RecordingResult> {
      const rec = active
      if (!rec)
        throw new Error(
          "No video recording has been started in this tab. Call browser.recording.start({tabID}), perform the interaction to capture, then call browser.recording.stop({tabID}).",
        )

      if (signal?.aborted) {
        active = undefined
        await abortRecording(rec, new Error("Video recording cancelled."))
        abortError(signal)
      }

      const cancelled = Promise.withResolvers<never>()
      const onAbort = () => {
        void abortRecording(rec, new Error("Video recording cancelled.")).finally(() => {
          if (active === rec) active = undefined
          cancelled.reject(
            new Error(
              "Browser operation was cancelled. Inspect the tab before deciding to repeat an action; cancellation does not undo changes already made.",
            ),
          )
        })
      }
      signal?.addEventListener("abort", onAbort, { once: true })

      try {
        return await Promise.race([finalize(rec, false), cancelled.promise])
      } finally {
        signal?.removeEventListener("abort", onAbort)
        if (active === rec) active = undefined
      }
    },
    async dispose() {
      if (disposed) return
      disposed = true
      offNav()
      const rec = active
      active = undefined
      if (rec && !rec.completed) {
        await abortRecording(rec, new Error("Browser tab was closed while video recording was active."))
      }
    },
  }
}
