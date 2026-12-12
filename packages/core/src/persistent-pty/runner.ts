export * as PersistentPtyRunner from "./runner.js"

import crypto from "node:crypto"
import { rm } from "node:fs/promises"
import { Deferred, Duration, Effect, Semaphore } from "effect"
import type { Pty } from "@omnixa/schema/pty"
import type { Session } from "@omnixa/schema/session"
import type { Sandbox } from "../sandbox/index.js"
import type { PersistentPty } from "./index.js"

export interface RunInput {
  readonly sessionID: Session.ID
  readonly command: string
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
  readonly shell?: string
  readonly stdin?: string
  readonly timeoutMs?: number
  readonly sandbox?: Sandbox.Interface
  readonly sandboxContext?: Sandbox.ExecutionContext
}

export interface RunResult {
  readonly ptyID: Pty.ID
  readonly output: string
  readonly exitCode: number | undefined
  readonly timeout: boolean
}

interface SessionSlot {
  ptyID?: Pty.ID
  readonly lock: Semaphore.Semaphore
}

// Strip ANSI/OSC terminal escape sequences when locating deterministic sentinel markers.
// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~])/g

function stripControl(text: string) {
  return text.replace(ANSI_PATTERN, "").replace(/\r\n/g, "\n").replace(/\r/g, "")
}

export function create(pty: PersistentPty.Interface) {
  const slots = new Map<Session.ID, SessionSlot>()

  const getSlot = (sessionID: Session.ID) => {
    const existing = slots.get(sessionID)
    if (existing) return existing
    const created: SessionSlot = { lock: Semaphore.makeUnsafe(1) }
    slots.set(sessionID, created)
    return created
  }

  const ensureTerminal = Effect.fn("PersistentPtyRunner.ensureTerminal")(function* (
    slot: SessionSlot,
    input: RunInput,
  ) {
    if (slot.ptyID) {
      const existing = yield* pty
        .get(slot.ptyID)
        .pipe(Effect.catchTag("PersistentPty.NotFoundError", () => Effect.succeed(undefined)))
      if (existing && existing.status === "running") return existing
      slot.ptyID = undefined
    }

    const shellPath = input.shell ?? "/bin/sh"
    const info = yield* pty.create(input.sessionID, {
      command: shellPath,
      args: [],
      cwd: input.cwd,
      title: "persistent-shell",
      env: {
        ...input.env,
        PS1: "",
        PS2: "",
        PROMPT_COMMAND: "",
        TERM: "dumb",
      },
      cols: 160,
      rows: 48,
      ...(input.sandbox
        ? {
            sandbox: {
              service: input.sandbox,
              context: input.sandboxContext,
              executionID: `pty_${crypto.randomUUID()}`,
            },
          }
        : {}),
    })

    // Disable TTY echo and prompt noise once on startup so command boundaries stay clean.
    yield* pty.write(info.id, "stty -echo 2>/dev/null; PS1=''; PS2=''; PROMPT_COMMAND=''\n")
    slot.ptyID = info.id
    return info
  })

  const closeSession = Effect.fn("PersistentPtyRunner.closeSession")(function* (sessionID: Session.ID) {
    const slot = slots.get(sessionID)
    if (!slot) return
    slots.delete(sessionID)
    const id = slot.ptyID
    slot.ptyID = undefined
    if (!id) return
    yield* pty.remove(id).pipe(Effect.ignore)
  })

  const dispose = Effect.fn("PersistentPtyRunner.dispose")(function* () {
    const ids = Array.from(slots.keys())
    yield* Effect.forEach(ids, closeSession, { concurrency: "unbounded" })
  })

  const run = Effect.fn("PersistentPtyRunner.run")(function* (input: RunInput) {
    if (process.platform === "win32") {
      return yield* Effect.fail(
        new Error("Persistent terminal daemon is unavailable on Windows (omnixa-pty does not support win32)."),
      )
    }

    const slot = getSlot(input.sessionID)
    return yield* slot.lock.withPermits(1)(
      Effect.gen(function* () {
        const terminal = yield* ensureTerminal(slot, input).pipe(
          Effect.mapError((error) => new Error(error.message, { cause: error })),
        )

        const token = crypto.randomBytes(16).toString("hex")
        const beginMarker = `__OMNIXA_BEGIN_${token}__`
        const endPrefix = `__OMNIXA_END_${token}:`
        const endPattern = new RegExp(`${endPrefix}(-?\\d+)__`)

        const done = yield* Deferred.make<{ readonly output: string; readonly exitCode: number }, Error>()
        const decoder = new TextDecoder()
        let buffer = ""

        const inspectBuffer = () => {
          const clean = stripControl(buffer)
          const beginIdx = clean.indexOf(beginMarker)
          if (beginIdx < 0) return
          const afterBeginStart = beginIdx + beginMarker.length
          const bodyStart = clean[afterBeginStart] === "\n" ? afterBeginStart + 1 : afterBeginStart
          const tail = clean.slice(bodyStart)
          const match = endPattern.exec(tail)
          if (!match) return
          const exitCode = Number(match[1])
          const rawBody = tail.slice(0, match.index)
          const output = rawBody.endsWith("\n") ? rawBody.slice(0, -1) : rawBody
          Deferred.doneUnsafe(done, Effect.succeed({ output, exitCode }))
        }

        const current = yield* pty
          .get(terminal.id)
          .pipe(Effect.mapError((error) => new Error(error instanceof Error ? error.message : String(error))))
        const attachment = yield* pty
          .attach(terminal.id, {
            cursor: current.output.tail,
            attachmentID: `runner_${crypto.randomUUID()}`,
            role: "observer",
            onEvent: (event) => {
              if (event.type === "output") {
                buffer += decoder.decode(event.data, { stream: true })
                inspectBuffer()
                return
              }
              if (event.type === "exited") {
                if (slot.ptyID === terminal.id) slot.ptyID = undefined
                Deferred.doneUnsafe(
                  done,
                  Effect.fail(
                    new Error(
                      `Persistent terminal exited (code=${String(event.exitCode)}) before command completed; command was NOT replayed.`,
                    ),
                  ),
                )
              }
            },
            onEnd: () => {
              Deferred.doneUnsafe(
                done,
                Effect.fail(
                  new Error(
                    "Persistent terminal stream disconnected before command completed; command was NOT replayed.",
                  ),
                ),
              )
            },
          })
          .pipe(Effect.mapError((error) => new Error(error instanceof Error ? error.message : String(error))))

        attachment.activate()

        const finishAndDetach = Effect.sync(() => attachment.detach())

        // Write sentinel-framed command envelope.
        // To preserve exact stdin bytes (empty "", no trailing newline, and >4096-byte single lines
        // that would otherwise be truncated by the PTY canonical input buffer) WITHOUT leaving
        // orphaned temp files on timeout/cancel/early exit, open the decoded temp file on fd 3 and
        // immediately unlink it BEFORE running the command (POSIX open-and-unlink). Host cleanup
        // also removes the deterministic path on error/timeout in case interruption hits during write.
        const stdinTempPath =
          input.stdin !== undefined && input.stdin.length > 0 ? `/tmp/omnixa-pty-in-${token}.tmp` : undefined
        const cleanupStdinTemp = stdinTempPath
          ? Effect.promise(() => rm(stdinTempPath, { force: true }).catch(() => undefined))
          : Effect.void

        let body: string
        if (input.stdin === undefined) {
          body = `${input.command}\n__omnixa_rc=$?`
        } else if (input.stdin.length === 0) {
          body = `{\n${input.command}\n} < /dev/null\n__omnixa_rc=$?`
        } else {
          const b64Marker = `__OMNIXA_B64_${token}__`
          const encoded = Buffer.from(input.stdin, "utf8").toString("base64")
          const wrappedLines: string[] = []
          for (let offset = 0; offset < encoded.length; offset += 76) {
            wrappedLines.push(encoded.slice(offset, offset + 76))
          }
          body = [
            `__omnixa_in='${stdinTempPath}'`,
            `(umask 077; base64 -d <<'${b64Marker}' > "$__omnixa_in")`,
            ...wrappedLines,
            b64Marker,
            `exec 3< "$__omnixa_in"`,
            `rm -f "$__omnixa_in"`,
            `{`,
            input.command,
            `} <&3`,
            `__omnixa_rc=$?`,
            `exec 3<&-`,
          ].join("\n")
        }
        const envelope = [
          `printf '\\n%s\\n' '${beginMarker}'`,
          body,
          `printf '\\n%s%d__\\n' '${endPrefix}' "$__omnixa_rc"`,
          "",
        ].join("\n")

        yield* pty.write(terminal.id, envelope).pipe(
          Effect.tapError(() => finishAndDetach.pipe(Effect.andThen(cleanupStdinTemp))),
          Effect.mapError((error) => new Error(error instanceof Error ? error.message : String(error))),
        )

        const interruptAndCleanup = Effect.gen(function* () {
          yield* pty.write(terminal.id, "\x03").pipe(Effect.ignore)
          yield* finishAndDetach
          if (slot.ptyID === terminal.id) slot.ptyID = undefined
          yield* pty.remove(terminal.id).pipe(Effect.ignore)
          yield* cleanupStdinTemp
        })

        const awaited = Deferred.await(done).pipe(
          Effect.ensuring(finishAndDetach.pipe(Effect.andThen(cleanupStdinTemp))),
          Effect.onInterrupt(() => interruptAndCleanup),
        )

        const timeoutMs = input.timeoutMs ?? 0
        if (timeoutMs > 0) {
          const outcome = yield* awaited.pipe(Effect.timeoutOption(Duration.millis(timeoutMs)))
          if (outcome._tag === "None") {
            // Send Ctrl-C and tear down the timed-out terminal so no runaway foreground child persists.
            yield* interruptAndCleanup
            const clean = stripControl(buffer)
            const beginIdx = clean.indexOf(beginMarker)
            const partial = beginIdx >= 0 ? clean.slice(beginIdx + beginMarker.length).replace(/^\n/, "") : ""
            return {
              ptyID: terminal.id,
              output: partial,
              exitCode: undefined,
              timeout: true,
            }
          }
          return {
            ptyID: terminal.id,
            output: outcome.value.output,
            exitCode: outcome.value.exitCode,
            timeout: false,
          }
        }

        const completed = yield* awaited
        return {
          ptyID: terminal.id,
          output: completed.output,
          exitCode: completed.exitCode,
          timeout: false,
        }
      }),
    )
  })

  return {
    run,
    closeSession,
    dispose,
  }
}
