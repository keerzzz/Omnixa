import { spawn } from "node:child_process"
import { Readable } from "node:stream"
import { Schema } from "effect"
import { app } from "electron"
import type { packagePilot } from "@omnixa/plugin/package-pilot"
import { openPackageChannel } from "./package-channel"
import { PackageComposerRevoked } from "../../shared/ipc-rpc/events"
import { emitIpcEvent } from "../ipc-events"
import { getMainWindows } from "../windows"
import { SidecarCredentials } from "./sidecar-credentials"

let current: ReturnType<typeof openPackageChannel> | undefined

let stopping: Promise<void> | undefined

let starting: Promise<SidecarCredentials.Data> | undefined

export function packageChannel() {
  if (current?.sidecar !== SidecarCredentials.get()) return undefined

  return current
}

/** Send withdrawals only. An event is never authority to execute an archive in another window. */
export function revokePackageWindows(instance: string, directory?: string, packageID?: string, digest?: string) {
  const event = new PackageComposerRevoked({
    instance,
    ...(directory && { directory }),
    ...(packageID && { packageID }),
    ...(digest && { digest }),
  })

  getMainWindows().forEach((win) => emitIpcEvent(win.webContents, event))
}

type Pilot = NonNullable<ReturnType<typeof packagePilot>>

export function connectPilot(binary: string, pilot: Pilot): Promise<SidecarCredentials.Data> {
  if (current?.connection() && current.sidecar === SidecarCredentials.get()) return Promise.resolve(current.sidecar)
  current?.close()
  starting ??= launch(binary, pilot).finally(() => {
    starting = undefined
  })

  return starting
}

/** Only an explicitly isolated packaged launch uses this private pipe. EOF on stdin owns the child's lifetime. */
async function launch(binary: string, pilot: Pilot) {
  if (!app.isPackaged || app.getPath("userData") !== pilot.desktop) throw new Error("unisolatedPilot")
  await stopping

  const child = spawn(binary, ["serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: pilot.root,
    stdio: ["pipe", "ignore", "ignore", "pipe"],
    windowsHide: true,
    env: { ...process.env, OMNIXA_DISABLE_MODELS_FETCH: "true", OMNIXA_DISABLE_EMBEDDED_WEB_UI: "true" },
  })

  const pipe = child.stdio[3]
  const exited = new Promise<void>((resolve) => child.once("close", () => resolve()))

  const stop = () => {
    stopping = exited
    child.stdin?.end()
  }

  child.stdin?.on("error", () => {})
  app.once("before-quit", stop)

  try {
    if (!(pipe instanceof Readable)) throw new Error("missingPipe")

    const data = await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => fail(), 60_000)

      const fail = () => {
        clearTimeout(timer)
        reject(new Error("privateHandoffFailed"))
      }

      let line = ""
      child.once("error", fail)
      child.once("exit", fail)
      pipe.once("error", fail)
      pipe.once("end", fail)
      pipe.setEncoding("utf8")
      pipe.on("data", (part: string) => {
        line += part

        if (line.length > 65536) return fail()

        if (!line.endsWith("\n")) return
        clearTimeout(timer)

        try {
          resolve(Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(line))
        } catch {
          fail()
        }

        line = ""
        pipe.destroy()
      })
    })

    const approved = pilot.approvedDigests ?? pilot.approvedDigest
    const channel = openPackageChannel(data, pilot.directories, fetch, approved)

    if (child.exitCode !== null || child.signalCode !== null) throw new Error("connectionChanged")
    const connection = channel.connection()

    if (connection?.approvedDigest || connection?.approvedDigests?.length)
      channel.signal.addEventListener("abort", () => revokePackageWindows(connection.instance), { once: true })
    channel.signal.addEventListener("abort", stop, { once: true })
    current = channel
    SidecarCredentials.set(channel.sidecar)
    app.off("before-quit", stop)
    app.once("before-quit", channel.close)
    child.once("exit", () => {
      channel.close()
      app.off("before-quit", channel.close)

      if (current === channel) current = undefined
    })

    return channel.sidecar
  } catch {
    app.off("before-quit", stop)
    stop()
    throw new Error("privateHandoffFailed")
  }
}
