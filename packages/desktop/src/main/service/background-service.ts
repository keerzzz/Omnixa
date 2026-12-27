import { app } from "electron"
import { Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import { readFileSync } from "node:fs"
import { homedir, hostname, userInfo } from "node:os"
import { BackgroundServiceState } from "./background-service-state"
import { cleanStages } from "./cli-stages"
import { DesktopCli } from "./desktop-cli"
import { connectManagementHandoff, type ManagementHandoffLease } from "./management-handoff"
import { SidecarCredentials } from "./sidecar-credentials"
import { sidecarProbe } from "./sidecar-probe"
import type { ManagementBuildManifest } from "@omnixa/plugin/management-identity"

export * as BackgroundService from "./background-service"

export interface Interface {
  readonly connection: Effect.Effect<SidecarCredentials.Data>
  readonly reconnect: Effect.Effect<SidecarCredentials.Data>
}

export class Service extends Context.Service<Service, Interface>()("omnixa/desktop/BackgroundService") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const context = yield* Effect.context<FileSystem.FileSystem | Path.Path | DesktopCli.Service>()

    // The active handoff lives across reconnects; replacing it closes the previous lease first.
    let current: { readonly close: () => void } | undefined

    const state = {
      close: () => {
        current?.close()
        current = undefined
      },
      set(next: typeof current) {
        if (current !== next) current?.close()
        current = next
      },
    }

    app.once("before-quit", state.close)
    const connectMode = (mode: "initial" | "reconnect") => connect(mode, state).pipe(Effect.provide(context))

    return Service.of(
      yield* BackgroundServiceState.make({
        initial: connectMode("initial"),
        reconnect: connectMode("reconnect").pipe(Effect.orDie),
      }),
    )
  }),
)

const connect = Effect.fn("BackgroundService.connect")(function* (
  mode: "initial" | "reconnect",
  handoffState: {
    readonly close: () => void
    readonly set: (next: { readonly close: () => void } | undefined) => void
  },
) {
  // Reconnect withdraws management before resolving or probing a replacement service.
  if (mode === "reconnect") handoffState.close()
  yield* Effect.logInfo("starting v2 background service")
  const path = yield* Path.Path
  const desktopCli = yield* DesktopCli.Service
  const runFork = Effect.runForkWith(yield* Effect.context<FileSystem.FileSystem | Path.Path>())
  const isolated = !app.isPackaged && process.env.OMNIXA_DESKTOP_ISOLATED_SERVER === "1"
  const cli = yield* desktopCli.resolve
  // resolve is cached across reconnects, whereas the actual staged executable may have changed.
  const signed = cli.management
  const staged = cli.binary

  const trusted =
    signed === undefined ||
    (staged !== undefined &&
      (yield* Effect.promise(async () => {
        const { verifyManagementCli } = await import("@omnixa/plugin/management-artifact")

        return !!(await verifyManagementCli({ file: staged }, signed.cli)) && signed.unchanged()
      })))

  if (process.env.OMNIXA_PACKAGE_PILOT !== undefined) {
    const { packagePilot } = yield* Effect.promise(() => import("@omnixa/plugin/package-pilot"))
    const { connectPilot } = yield* Effect.promise(() => import("./package-sidecar"))
    const pilot = packagePilot(process.env)
    const binary = cli.binary

    if (!binary || !pilot || !trusted) throw new Error("invalidPilot")

    return yield* Effect.tryPromise(() => connectPilot(binary, pilot))
  }

  const version = mode === "initial" ? cli.version : undefined

  if (isolated) process.env.XDG_STATE_HOME = app.getPath("userData")

  // A service is registered by the CLI's channel file. Non-isolated development source runs register as
  // local; packaged or isolated builds use the channel-independent service.json.
  const serviceFile = path.join(
    process.env.XDG_STATE_HOME || path.join(homedir(), ".local", "state"),
    "omnixa",
    (isolated && process.env.OMNIXA_DESKTOP_SERVER_CHANNEL === "local") || (!isolated && cli.binary === undefined)
      ? "service-local.json"
      : "service.json",
  )

  const client = yield* Effect.promise(() => import("@omnixa/client/service"))

  const ensure = async () => {
    if (!trusted) {
      const existing = await client.Service.discover({ file: serviceFile, version })

      if (!existing) throw new Error("No compatible service and the staged CLI failed verification")

      return existing
    }

    return client.Service.ensure({
      file: serviceFile,
      version,
      // A fixed port makes a second contender fail to bind and back off; port 0 never collides, so two
      // services could boot against the same database.
      command: [
        ...cli.command,
        "serve",
        "--service",
        ...(isolated ? ["--hostname", "0.0.0.0", "--port", String(0x6f6c)] : []),
      ],
      onStart: (reason, previousVersion) =>
        runFork(Effect.logInfo("v2 CLI background service starting", { reason, previousVersion })),
    })
  }

  // A compatible service the entry module already found is adopted at once; ensure() still runs
  // afterwards for its side effects (terminal handoff completion), off the renderer's path.
  // The probe does not carry the registered password, so a discovered endpoint is only used when the
  // registration file confirms it; otherwise the ordinary ensure path supplies the credential.
  const early = mode === "initial" && !isolated ? yield* Effect.promise(sidecarProbe) : undefined
  const earlyPassword = early === undefined ? undefined : registeredPassword(serviceFile, early.url)

  if (early && earlyPassword !== undefined) yield* Effect.sync(() => void ensure().catch(() => undefined))

  const service =
    early && earlyPassword !== undefined
      ? { url: early.url, auth: { type: "basic" as const, password: earlyPassword } }
      : yield* Effect.tryPromise(ensure)

  if (service.auth?.type !== "basic") throw new Error("V2 CLI background service did not provide authentication")
  const url = new URL(service.url)

  if (url.hostname === "0.0.0.0") url.hostname = "127.0.0.1"
  yield* Effect.logInfo("v2 CLI background service ready", {
    version,
    probed: !!early && earlyPassword !== undefined,
    ...endpoint(url.origin),
  })

  // Only packaged and isolated builds run a staged copy; any other binary sits in the source tree.
  // The service now runs the current version, so an older copy at most belongs to a process still exiting.
  if (mode === "initial" && (app.isPackaged || isolated) && cli.binary)
    runFork(
      cleanStages(cli.binary).pipe(
        Effect.catch((error) => Effect.logError("failed to clean staged v2 CLIs", { error })),
      ),
    )

  const ready =
    !signed || !trusted
      ? {}
      : yield* Effect.promise(() =>
          establishLease({
            serviceFile,
            url: url.origin,
            password: service.auth?.password ?? "",
            version: cli.version,
            executable: cli.binary,
            signedCli: signed.cli,
          }),
        )

  handoffState.set(ready.handoff)

  const data: SidecarCredentials.Data = { url: url.origin, password: service.auth.password }

  if (ready.lease) {
    if (ready.lease.lifecycle) data.lifecycle = ready.lease.lifecycle
    data.managementRead = {
      instance: ready.lease.instance,
      key: ready.lease.readKey,
      directories: [...ready.lease.directories],
      leaseID: ready.lease.leaseID,
      expiresAt: ready.lease.expiresAt,
    }
    data.managementExecution = {
      instance: ready.lease.instance,
      leaseID: ready.lease.leaseID,
      key: ready.lease.executionKey,
      expiresAt: ready.lease.expiresAt,
    }
  }

  SidecarCredentials.set(data)

  return data
})

/**
 * The private management handoff is optional: any failure leaves the ordinary service connected with no
 * management credentials and only logs a fixed, non-secret reason.
 */
const establishLease = async (input: {
  readonly serviceFile: string
  readonly url: string
  readonly password: string
  readonly version: string
  readonly executable: string | undefined
  readonly signedCli: ManagementBuildManifest["files"][number]
}): Promise<{ readonly handoff?: { readonly close: () => void }; readonly lease?: ManagementHandoffLease }> => {
  // Only the lease this handoff issued may clear credentials, so a late close of an older lease cannot
  // strip a newer handoff that replaced it.
  let issuedLeaseID: string | undefined

  const result = await connectManagementHandoff({
    serviceFile: input.serviceFile,
    expected: {
      url: input.url,
      password: input.password,
      version: input.version,
      executable: input.executable,
      signedCli: input.signedCli,
    },
    desktop: {
      pid: process.pid,
      // Electron owns the authoritative userData path; the single-instance lock lives there.
      userData: desktopUserData(),
      hostname: hostname(),
      username: userInfo().username,
    },
    onLost: () => {
      // A closed lease drops only the management credentials; the ordinary service connection stays.
      const current = SidecarCredentials.get()

      if (current === undefined || issuedLeaseID === undefined) return

      if (current.managementRead?.leaseID !== issuedLeaseID) return
      SidecarCredentials.set({ url: current.url, password: current.password })
    },
  })

  if (!result.ok) {
    console.warn("management handoff unavailable", { reason: result.reason })

    return {}
  }

  issuedLeaseID = result.lease.leaseID

  return { handoff: { close: result.close }, lease: result.lease }
}

const Registration = Schema.Struct({
  url: Schema.String.check(Schema.isMinLength(1)),
  password: Schema.String.check(Schema.isMinLength(1)),
})

const decodeRegistration = Schema.decodeUnknownOption(Schema.fromJsonString(Registration))

/** The password of the registration that matches the discovered endpoint, if the file is well-formed. */
function registeredPassword(serviceFile: string, url: string): string | undefined {
  try {
    const decoded = decodeRegistration(readFileSync(serviceFile, "utf8"))

    if (Option.isNone(decoded) || !URL.canParse(decoded.value.url)) return undefined

    return new URL(decoded.value.url).origin === new URL(url).origin ? decoded.value.password : undefined
  } catch {
    return undefined
  }
}

function desktopUserData() {
  try {
    return app.getPath("userData")
  } catch {
    return ""
  }
}

function endpoint(url: string | undefined) {
  if (!url || !URL.canParse(url)) return {}
  const parsed = new URL(url)

  return { url, hostname: parsed.hostname, port: parsed.port }
}
