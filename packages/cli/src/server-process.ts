export * as ServerProcess from "./server-process"

import { NodeServices } from "@effect/platform-node"
import { Service } from "@omnixa/client/effect/service"
import type { ManagementLeaseOptions, ManagementLeaseSource } from "@omnixa/server/management-lease"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Flock } from "@omnixa/util/flock"
import { Global } from "@omnixa/util/global"
import { OMNIXA_ARTIFACT, OMNIXA_CHANNEL, OMNIXA_VERSION } from "./version"
import { AppProcess } from "@omnixa/util/process"
import { randomBytes, randomUUID } from "node:crypto"
import path from "node:path"
import { Effect, FileSystem, Option, Redacted, Result, Schema } from "effect"
import { PersistentPty } from "@omnixa/schema/persistent-pty"
import { HttpServer } from "effect/http"
import { NetAddress } from "effect/net"
import { Env } from "./env"
import { ServiceConfig } from "./services/service-config"
import { RetainedImage } from "./services/retained-image"
import { ServiceRegistration } from "./services/service-registration"
import { RemoteTunnel } from "./services/remote-tunnel"
import { WebUi } from "./services/web-ui"
import { databasePath } from "./database-path"
import { admitPackagedDesktop, managementBuildTrust } from "./management-identity"

export type Mode = "default" | "service" | "stdio"

export type Options = {
  readonly mode: Mode
  readonly hostname?: string
  readonly port?: number
  readonly cors?: readonly string[]
}

// The process effect lives until server shutdown; tracing it would parent every request to one process-lifetime trace.
export const run = Effect.fnUntraced(function* (options: Options) {
  return yield* processEffect(options).pipe(
    Effect.provide(
      LayerNode.compile(LayerNode.group([Global.node, AppProcess.node]), {
        replacements: [
          Global.node.replace(
            Global.layerWith(process.env.OMNIXA_CONFIG_DIR ? { config: process.env.OMNIXA_CONFIG_DIR } : {}),
          ),
        ],
      }),
    ),
    Effect.provide(NodeServices.layer),
  )
})

const processEffect = Effect.fnUntraced(function* (options: Options) {
  const pilot =
    process.env.OMNIXA_PACKAGE_PILOT === undefined
      ? undefined
      : yield* Effect.tryPromise(async () => {
          const { packagePilot } = await import("@omnixa/plugin/package-pilot")
          const { fstatSync } = await import("node:fs")
          if (
            options.mode !== "stdio" ||
            options.hostname !== "127.0.0.1" ||
            options.port !== 0 ||
            options.cors?.length
          )
            throw new Error("invalidPilot")
          const pipe = fstatSync(3)
          if (!pipe.isFIFO() && !pipe.isSocket()) throw new Error("missingPipe")
          const pilot = packagePilot(process.env)
          delete process.env.OMNIXA_PACKAGE_PILOT
          return pilot
        })
  const inherited = process.env.OMNIXA_PTY_HANDOFF
  delete process.env.OMNIXA_PTY_HANDOFF
  const handoff =
    inherited === undefined
      ? undefined
      : yield* Schema.decodeUnknownEffect(Schema.fromJsonString(PersistentPty.Handoff))(inherited).pipe(
          Effect.catch(() =>
            Effect.logWarning("Ignoring invalid PTY restart handoff; persistent terminals will start fresh").pipe(
              Effect.as(undefined),
            ),
          ),
        )
  const global = yield* Global.Service
  if (options.mode === "service") yield* Effect.sync(() => process.chdir(global.home))
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const foreground = options.mode === "default"
      const serviceOptions = options.mode === "service" ? yield* ServiceConfig.options() : undefined
      const config = options.mode === "service" ? yield* ServiceConfig.read() : {}
      const hostname = options.hostname ?? config.hostname ?? "127.0.0.1"
      const explicitPort = options.port ?? config.port
      const preferredPort = explicitPort ?? (options.mode === "service" ? ServiceConfig.defaultPort() : undefined)
      const startup = { lease: undefined as Flock.Lease | undefined }
      const releaseStartupLease = Effect.promise(async () => {
        const current = startup.lease
        startup.lease = undefined
        await current?.release()
      }).pipe(Effect.ignore)
      yield* Effect.addFinalizer(() => releaseStartupLease)
      if (serviceOptions !== undefined) {
        startup.lease = yield* Effect.promise(() =>
          Flock.acquire(serviceOptions.file + ".startup", {
            dir: path.join(global.state, "locks"),
            staleMs: 30_000,
            timeoutMs: 20_000,
          }),
        )
      }
      const findIncumbent =
        serviceOptions === undefined
          ? undefined
          : yield* serviceElection(
              serviceOptions,
              explicitPort === undefined ? undefined : serviceURL(hostname, explicitPort),
            )
      if (findIncumbent !== undefined && (yield* findIncumbent) !== undefined) return
      // Keep a package-manager or curl install replaceable while the service runs; Desktop updates its own copy.
      if (options.mode === "service" && process.platform === "win32" && RetainedImage.installed(global.home))
        yield* RetainedImage.retain(global.cache, "service")
      const { start } = yield* Effect.promise(() => import("@omnixa/server/process"))
      const environmentPassword = yield* Env.password
      // Keep the lease credential out of the environment inherited by tools and MCP child processes.
      delete process.env.OMNIXA_PASSWORD
      delete process.env.OMNIXA_SERVER_PASSWORD
      const password =
        options.mode === "service"
          ? config.password || randomBytes(32).toString("base64url")
          : environmentPassword
            ? Redacted.value(environmentPassword)
            : randomBytes(32).toString("base64url")
      if (!password) return yield* Effect.fail(new Error("Missing server password"))
      const packages = pilot
        ? yield* Effect.acquireRelease(
            Effect.tryPromise(async () => {
              const { DatabaseSync } = await import("node:sqlite")
              const { PackageStore } = await import("@omnixa/plugin/package-store")
              const { grantPackages } = await import("@omnixa/server/package-grant")
              const { grantManagementRead } = await import("@omnixa/server/management-read")
              const db = new DatabaseSync(path.join(pilot.root, "data", "packages.sqlite"))
              const approved = pilot.approvedDigests ?? pilot.approvedDigest
              const store = new PackageStore(db, OMNIXA_VERSION, approved)
              const grant = grantPackages(pilot.directories, store)
              const management = grantManagementRead(grant.handoff, store)
              return {
                db,
                grant,
                management,
                approvedDigest: pilot.approvedDigest,
                approvedDigests: pilot.approvedDigests,
              }
            }),
            (owner) =>
              Effect.sync(() => {
                owner.grant.revoke()
                owner.management.revoke()
                owner.db.close()
              }),
          )
        : undefined
      // The ordinary service owns its channel package database. Failure to open it degrades package
      // management only; the service still starts and never falls back to an in-memory or global allowlist.
      const packageDatabase =
        options.mode === "service" && pilot === undefined
          ? yield* Effect.acquireRelease(
              Effect.tryPromise(async () => {
                const { PackageDatabase } = await import("@omnixa/plugin/package-database")
                return PackageDatabase.open({ data: global.data, channel: OMNIXA_CHANNEL, version: OMNIXA_VERSION })
              }).pipe(
                Effect.catch(() =>
                  Effect.logWarning("package database unavailable; package management is disabled").pipe(
                    Effect.as(undefined),
                  ),
                ),
              ),
              (database) => Effect.sync(() => database?.close()),
            )
          : undefined
      const instanceID = randomUUID()
      // Recovery runs before a Desktop connects. Only a local service built with its own sealed host
      // can recover approved isolated packages. The method policy controls RPC, not package admission.
      const isolatedPolicy = managementBuildTrust?.isolated
      const address = NetAddress.ipFromString(hostname)
      const isolation =
        packageDatabase &&
        isolatedPolicy &&
        config.remote === undefined &&
        Result.isSuccess(address) &&
        NetAddress.isLoopback(address.success)
          ? yield* Effect.acquireRelease(
              Effect.promise(async () => {
                const { isolatedHost } = await import("./isolated-host")
                return isolatedHost(global.cache, isolatedPolicy)
              }),
              (host) => Effect.promise(() => host?.close() ?? Promise.resolve()),
            )
          : undefined
      // Ordinary services always carry an execution authority (closed unless a lease is active), so a
      // managed management RPC can never fall back to guard-only dispatch. The pilot keeps its own path.
      const management = pilot
        ? undefined
        : yield* Effect.promise(async () => {
            const { grantManagementExecution } = await import("@omnixa/server/management-execution")
            const { grantLeaseManagementRead } = await import("@omnixa/server/management-read")
            const { grantLeasePackages } = await import("@omnixa/server/package-grant")
            const leaseRef: { current?: ManagementLeaseSource; control?: ManagementLeaseOptions["control"] } = {}
            const snapshot = () => leaseRef.current?.snapshot()
            return {
              leaseRef,
              grant: packageDatabase
                ? grantLeasePackages({ snapshot, database: packageDatabase, instance: instanceID, isolation })
                : undefined,
              read: packageDatabase
                ? grantLeaseManagementRead({
                    snapshot,
                    database: packageDatabase,
                    store: packageDatabase.store,
                    databaseOwned: () => packageDatabase.owns(),
                  })
                : undefined,
              execution: grantManagementExecution({
                source: snapshot,
                policy: isolation?.policy.packages ?? [],
                database: packageDatabase,
              }),
            }
          })
      const transform = yield* WebUi.handler()
      const remote = { urls: [] as ReadonlyArray<string> }
      const launchAt = (candidatePort: number | undefined) =>
        start(
          {
            app: {
              name: process.env.OMNIXA_CLIENT ?? OMNIXA_ARTIFACT,
              version: OMNIXA_VERSION,
              channel: OMNIXA_CHANNEL,
            },
            hostname,
            port: candidatePort,
            cors: options.cors ?? config.cors,
            password,
            pty: { handoff },
            simulation: truthy(process.env.OMNIXA_SIMULATE),
            database: {
              path: databasePath(global.data),
            },
            models: {
              url: process.env.OMNIXA_MODELS_URL,
              file: process.env.OMNIXA_MODELS_PATH,
              fetch: !pilot && !truthy(process.env.OMNIXA_DISABLE_MODELS_FETCH),
            },
            config: {
              directory: process.env.OMNIXA_CONFIG_DIR,
              project: !truthy(process.env.OMNIXA_CONFIG_PROJECT_DISABLE ?? process.env.OMNIXA_DISABLE_PROJECT_CONFIG),
              file: process.env.OMNIXA_CONFIG,
              content: process.env.OMNIXA_CONFIG_CONTENT,
            },
            windows: {
              gitbash: process.env.OMNIXA_GIT_BASH_PATH,
            },
            fs: {
              filewatcher: !truthy(process.env.OMNIXA_FILEWATCHER_DISABLE ?? process.env.OMNIXA_DISABLE_FILEWATCHER),
              fff:
                process.env.OMNIXA_DISABLE_FFF === undefined
                  ? process.platform !== "win32"
                  : !truthy(process.env.OMNIXA_DISABLE_FFF),
            },
          },
          serviceOptions === undefined
            ? undefined
            : {
                ...(management?.grant
                  ? {
                      packageControl: {
                        instance: instanceID,
                        ready: (control: NonNullable<ManagementLeaseOptions["control"]>) => {
                          management.leaseRef.control = control
                        },
                      },
                    }
                  : {}),
                onListen: (address, shutdown) =>
                  Effect.gen(function* () {
                    if (!config.password) yield* ServiceConfig.password(password)
                    const cleanup = yield* ServiceRegistration.register({
                      address,
                      password,
                      id: instanceID,
                      file: serviceOptions.file,
                      shutdown,
                    })
                    // Start the private lease socket only for an ordinary loopback-only service that owns its
                    // package database. Any failure closes management without affecting the ordinary service.
                    if (
                      management !== undefined &&
                      packageDatabase !== undefined &&
                      config.remote === undefined &&
                      NetAddress.isInetAddress(address) &&
                      NetAddress.isLoopback(address.address) &&
                      packageDatabase.owns() &&
                      packageDatabase.lockHeld()
                    ) {
                      const { createManagementLease } = yield* Effect.promise(
                        () => import("@omnixa/server/management-lease"),
                      )
                      // Socket callbacks run outside the CLI fiber. Keep diagnostics on the configured service logger.
                      const runFork = Effect.runForkWith(yield* Effect.context())
                      management.leaseRef.current = createManagementLease({
                        registrationFile: serviceOptions.file,
                        password,
                        instance: instanceID,
                        version: OMNIXA_VERSION,
                        serverURL: HttpServer.formatAddress(address),
                        database: packageDatabase,
                        control: (command, assertCurrent, retire) => {
                          const control = management.leaseRef.control
                          if (!control) return Promise.reject(new Error("notReady"))
                          return control(command, assertCurrent, retire)
                        },
                        admitDesktop: (peer) =>
                          admitPackagedDesktop(peer, (reason) => {
                            runFork(
                              Effect.logWarning("management build rejected").pipe(Effect.annotateLogs({ reason })),
                            )
                            return false
                          }),
                        log: (message, data) =>
                          void runFork(Effect.logInfo(message).pipe(Effect.annotateLogs(data ?? {}))),
                      })
                    }
                    yield* releaseStartupLease
                    return Effect.sync(() => {
                      management?.leaseRef.current?.stop()
                      management?.grant?.revoke()
                      if (management !== undefined) {
                        management.leaseRef.current = undefined
                        management.leaseRef.control = undefined
                      }
                    }).pipe(Effect.andThen(cleanup))
                  }),
              },
          transform,
          () => remote.urls,
          packages?.grant ?? management?.grant,
          pilot ? packages?.management : management?.read,
          packageDatabase ? { database: packageDatabase, isolation } : undefined,
          pilot === undefined ? management?.execution : undefined,
        )
      const launchImplicitService = Effect.gen(function* () {
        const base = preferredPort ?? ServiceConfig.defaultPort()
        const candidates = [base, ...Array.from({ length: 15 }, (_, index) => base + (index + 1) * 10), 0]
        let lastError: unknown
        for (const candidate of candidates) {
          const started = yield* launchAt(candidate).pipe(
            Effect.catchIf(addressInUse, (error) =>
              Effect.sync(() => {
                lastError = error
                return undefined
              }),
            ),
          )
          if (started !== undefined) return started
        }
        return yield* Effect.fail(
          new Error(`Unable to bind a local port for managed service on ${hostname}`, { cause: lastError }),
        )
      })
      const launch = launchAt(preferredPort)
      const server =
        serviceOptions !== undefined && explicitPort === undefined
          ? yield* launchImplicitService
          : yield* launch.pipe(
              Effect.catch((error) => {
                if (findIncumbent === undefined || !addressInUse(error)) return Effect.fail(error)
                return Effect.gen(function* () {
                  const deadline = Date.now() + 15_000
                  while (Date.now() < deadline) {
                    yield* Effect.sleep("100 millis")
                    if (Date.now() >= deadline) break
                    const found = yield* findIncumbent.pipe(Effect.timeoutOption(deadline - Date.now()))
                    if (Option.isSome(found) && found.value !== undefined) return undefined
                    if (Date.now() >= deadline) break
                    // Failed binds close their scope; a successful bind may take longer than this window to boot.
                    const server = yield* launch.pipe(Effect.catchIf(addressInUse, () => Effect.succeed(undefined)))
                    if (server !== undefined) return server
                  }
                  return yield* Effect.fail(
                    new Error(
                      `Managed service port ${explicitPort} on ${hostname} is already in use by another process. ` +
                        "Configure another port with `omnixa service set port <port>` and start the service again.",
                      { cause: error },
                    ),
                  )
                })
              }),
            )
      if (server === undefined) return
      if (serviceOptions !== undefined && config.remote !== undefined && NetAddress.isInetAddress(server.address)) {
        const bound = NetAddress.formatIp(server.address.address)
        // A wildcard bind also listens on loopback, which is all the tunnel needs to reach.
        const target =
          bound === "0.0.0.0" || bound === "::"
            ? `127.0.0.1:${server.address.port}`
            : NetAddress.formatInet(server.address)
        yield* Effect.forkScoped(
          RemoteTunnel.run({
            route: config.remote.route,
            target,
            onURL: (url) => {
              remote.urls = url === undefined ? [] : [url]
            },
          }),
        )
      }
      const url = HttpServer.formatAddress(server.address)
      if (packages) {
        const { writeSync, closeSync } = yield* Effect.promise(() => import("node:fs"))
        const payload = Buffer.from(
          JSON.stringify({
            ...packages.grant.handoff,
            ...(packages.approvedDigest ? { approvedDigest: packages.approvedDigest } : {}),
            ...(packages.approvedDigests ? { approvedDigests: packages.approvedDigests } : {}),
            managementRead: packages.management.handoff,
            server: new URL(url).origin,
            password,
          }) + "\n",
        )
        if (writeSync(3, payload) !== payload.length) throw new Error("privateHandoffFailed")
        closeSync(3)
        yield* waitForStdinClose()
        return
      }
      console.log(options.mode === "stdio" ? JSON.stringify({ url }) : `server listening on ${url}`)
      if (foreground && !environmentPassword) console.log(`server password ${password}`)
      return yield* options.mode === "service"
        ? server.shutdown
        : options.mode === "stdio"
          ? waitForStdinClose()
          : Effect.never
    }).pipe(Effect.annotateLogs({ role: "server" })),
  )
})

const decodeRegistered = Schema.decodeUnknownEffect(Schema.fromJsonString(Service.Info))

const serviceElection = Effect.fnUntraced(function* (
  serviceOptions: { readonly file: string; readonly version?: string },
  fallbackURL?: string,
) {
  const fs = yield* FileSystem.FileSystem
  const read = fs.readFileString(serviceOptions.file).pipe(Effect.orElseSucceed(() => undefined))
  const initial = fallbackURL === undefined ? undefined : yield* read
  return Effect.gen(function* () {
    // A legacy launcher can publish without taking the startup lock. Follow one handoff per check.
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = yield* read
      if (current === undefined) return undefined
      const info = yield* decodeRegistered(current).pipe(Effect.orElseSucceed(() => undefined))
      if (info === undefined) return undefined
      // incumbent reads the file itself. Pin its PID and credentials to the snapshot that supplied the URL.
      const snapshot = Effect.provideService(FileSystem.FileSystem, {
        ...fs,
        readFileString: (file, encoding) =>
          file === serviceOptions.file ? Effect.succeed(current) : fs.readFileString(file, encoding),
      })
      const probe = (url: string) => Service.incumbent({ ...serviceOptions, url }).pipe(snapshot)
      const incumbent = URL.canParse(info.url) ? yield* probe(info.url) : undefined
      if ((yield* read) !== current) continue
      // Only the initial registration may supply credentials for the requested port.
      if (incumbent !== undefined || current !== initial || fallbackURL === undefined || fallbackURL === info.url)
        return incumbent
      const fallback = yield* probe(fallbackURL)
      if ((yield* read) === current) return fallback
    }
    return yield* Effect.fail(new Error("Managed service registration changed repeatedly during startup"))
  })
})

function serviceURL(hostname: string, port: number) {
  return `http://${hostname.includes(":") ? `[${hostname}]` : hostname}:${port}`
}

function truthy(value?: string) {
  return value === "1" || value?.toLowerCase() === "true"
}

function addressInUse(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false
  if ("code" in error && error.code === "EADDRINUSE") return true
  return "cause" in error && addressInUse(error.cause)
}

function waitForStdinClose() {
  return Effect.callback<void>((resume) => {
    const close = () => resume(Effect.void)
    process.stdin.once("end", close)
    process.stdin.once("close", close)
    process.stdin.resume()
    if (process.stdin.readableEnded || process.stdin.destroyed) close()
    return Effect.sync(() => {
      process.stdin.off("end", close)
      process.stdin.off("close", close)
      process.stdin.pause()
    })
  })
}
