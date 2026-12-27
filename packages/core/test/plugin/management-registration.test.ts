import { describe, expect } from "bun:test"
import { Duration, Effect, Layer, LayerMap, Stream } from "effect"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Global } from "@omnixa/util/global"
import { ConfigPluginSource } from "@omnixa/core/config/plugin/source"
import { Instance } from "@omnixa/core/instance"
import { LocationServiceMap } from "@omnixa/core/location-services"
import { Location } from "@omnixa/core/location"
import { ManagedPackages } from "@omnixa/core/plugin/managed-packages"
import { Plugin } from "@omnixa/core/plugin"
import { Rpc } from "@omnixa/core/rpc"
import { AbsolutePath } from "@omnixa/core/schema"
import { Command } from "@omnixa/core/command"
import { SessionSchema } from "@omnixa/core/session/schema"
import { Database } from "../../src/database/database"
import { Bus } from "../../src/bus"
import { tempGlobalLayer } from "../fixture/global"
import { isolatedLocation } from "../fixture/isolated-location"
import { tmpdirScoped } from "../fixture/tmpdir"
import { pollWithTimeout, testEffect } from "../lib/effect"

const sourceLayer = Layer.succeed(
  ConfigPluginSource.Service,
  ConfigPluginSource.Service.of({ operations: () => Effect.succeed([]), changes: () => Stream.never }),
)

const instances = Layer.effect(
  LocationServiceMap.Service,
  Effect.gen(function* () {
    const map = yield* LayerMap.make(
      (ref: Location.Ref) => Instance.layer(ref, { discovery: false, replacements: bindings }),
      {
        idleTimeToLive: Duration.infinity,
      },
    )
    const bindings: LayerNode.Replacements = [
      Global.node.replace(tempGlobalLayer),
      ...isolatedLocation,
      ConfigPluginSource.node.replace(sourceLayer),
      LocationServiceMap.node.replace(Layer.succeed(LocationServiceMap.Service, map)),
      Instance.node.replace(
        Layer.succeed(Instance.Service, {
          provide: (session) => Effect.provide(map.get(session.location)),
        }),
      ),
    ]
    return map
  }),
)

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, LocationServiceMap.node]), [
    Global.node.replace(tempGlobalLayer),
    ...isolatedLocation,
    LocationServiceMap.node.replace(instances),
  ]),
)

const pluginSource = (options: {
  readonly rpcID: string
  readonly register: boolean
  readonly reregister?: boolean
}) => `
import { appendFile } from "node:fs/promises"
import { Schema } from ${JSON.stringify(import.meta.resolve("effect"))}

export default {
  id: "mgmt.server",
  async setup(ctx) {
    const definition = {
      id: ${JSON.stringify(options.rpcID)},
      methods: {
        ping: { input: Schema.Unknown, output: Schema.String },
        status: { input: Schema.Unknown, output: Schema.String },
      },
      events: {},
    }
    const handlers = {
      ping: async () => {
        await appendFile(new URL("./called", import.meta.url), "1")
        return "pong"
      },
      status: async () => "ok",
    }
    let registration = ${options.register ? "await ctx.rpc.register(definition, handlers)" : "undefined"}
    ${
      options.reregister
        ? `await ctx.command.transform((editor) => editor.add({
      name: "mgmt-reregister",
      execute: async () => {
        await registration.dispose()
        registration = await ctx.rpc.register(definition, handlers)
      },
    }))`
        : ""
    }
    return async () => {
      if (registration) await registration.dispose()
    }
  },
}
`

async function writePlugin(root: string, name: string, content: string) {
  await Bun.write(`${root}/${name}.mjs`, content)
  return `${root}/${name}.mjs`
}

describe("PluginSupervisor management registration snapshot", () => {
  it.live("a failed activation immediately leaves managed inventory even without an RPC change", () =>
    Effect.gen(function* () {
      const directory = yield* tmpdirScoped()
      const entryPath = yield* Effect.promise(() =>
        writePlugin(
          directory.path,
          "failing",
          `export default {
            id: "mgmt.server",
            async setup(ctx) {
              let failed = false
              await ctx.command.transform((editor) => {
                if (failed) throw new Error("private detail")
                editor.add({ name: "fail-runtime", execute: async () => {
                  failed = true
                  await ctx.command.reload()
                } })
              })
            },
          }`,
        ),
      )
      const locations = yield* LocationServiceMap.Service
      yield* Effect.gen(function* () {
        const plugins = yield* Plugin.Service
        const managed = yield* ManagedPackages.Service
        const commands = yield* Command.Service
        yield* plugins.awaitActivation
        const entry = {
          id: "mgmt.pkg",
          serverID: "mgmt.server",
          digest: "a".repeat(64),
          version: "1.0.0",
          activationNonce: "initial",
          entryPath,
          current: () => true,
        }
        const active = Effect.sync(() => managed.statuses().find((row) => row.status === "active"))
        yield* managed.select(entry.id, entry)
        const before = yield* pollWithTimeout(active, "managed activation did not settle")
        expect(before.activationGeneration).toBeDefined()
        expect(Object.keys(before).sort()).toEqual(["activationGeneration", "digest", "id", "serverID", "status"])
        yield* commands.execute({
          name: "fail-runtime",
          invocation: { sessionID: SessionSchema.ID.make("ses_test"), prompt: { text: "" }, delivery: "steer" },
        })
        expect(managed.statuses()).toEqual([
          {
            id: entry.id,
            serverID: entry.serverID,
            digest: entry.digest,
            status: "failed",
            error: expect.stringContaining("command.transform"),
          },
        ])
        yield* plugins.awaitActivation
        expect(yield* plugins.activeManaged(entry.serverID)).toBeUndefined()
        expect(yield* plugins.activationGeneration(entry.serverID)).toBeUndefined()
        expect(yield* commands.get("fail-runtime")).toBeUndefined()
        yield* managed.select(entry.id, { ...entry, activationNonce: "explicit-retry" })
        const restored = yield* pollWithTimeout(active, "explicit activation did not recover")
        expect(restored.activationGeneration).not.toBe(before.activationGeneration)
        yield* managed.select(entry.id, undefined)
        expect(managed.statuses()).toEqual([])
        expect(yield* plugins.activeManaged(entry.serverID)).toBeUndefined()
      }).pipe(
        Effect.scoped,
        Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(directory.path) }))),
      )
    }),
  )

  it.live(
    "records registration identity and method snapshot, and fails closed on same-generation re-registration",
    () =>
      Effect.gen(function* () {
        const directory = yield* tmpdirScoped()
        const entry = yield* Effect.promise(() =>
          writePlugin(directory.path, "managed", pluginSource({ rpcID: "mgmt.rpc", register: true, reregister: true })),
        )
        const locations = yield* LocationServiceMap.Service
        yield* Effect.gen(function* () {
          const plugins = yield* Plugin.Service
          const rpc = yield* Rpc.Service
          const managedPackages = yield* ManagedPackages.Service
          const commands = yield* Command.Service
          yield* plugins.awaitActivation

          yield* managedPackages.select("mgmt.pkg", {
            id: "mgmt.pkg",
            version: "1.0.0",
            digest: "a".repeat(64),
            serverID: "mgmt.server",
            entryPath: entry,
            activationNonce: "nonce-1",
            managementRpc: "mgmt.rpc",
            current: () => true,
          })
          yield* Effect.gen(function* () {
            for (let attempt = 0; attempt < 200; attempt++) {
              const status = managedPackages.statuses().find((item) => item.id === "mgmt.pkg")
              if (status?.status === "active") return undefined
              yield* Effect.sleep("10 millis")
            }
            return yield* Effect.fail(new Error("managed package did not become active"))
          })

          const active = managedPackages.statuses().find((item) => item.id === "mgmt.pkg")
          expect(active).toMatchObject({
            status: "active",
            serverID: "mgmt.server",
            digest: "a".repeat(64),
            managementRpc: "mgmt.rpc",
            methods: ["ping", "status"],
          })
          expect(active?.registrationID).toMatch(/^reg_/)
          expect(active?.activationGeneration).toBeDefined()
          const guard = {
            packageID: "mgmt.pkg",
            digest: "a".repeat(64),
            pluginID: "mgmt.server",
            activationGeneration: active!.activationGeneration!,
          }
          expect(yield* rpc.call("mgmt.rpc", "ping", {}, guard)).toBe("pong")

          // Same activation generation: dispose + re-register under a new registrationID is a contract violation.
          const invocation = {
            sessionID: SessionSchema.ID.make("ses_test"),
            prompt: { text: "" },
            delivery: "steer" as const,
          }
          yield* commands.execute({ name: "mgmt-reregister", invocation })
          yield* Effect.gen(function* () {
            for (let attempt = 0; attempt < 300; attempt++) {
              const status = managedPackages.statuses().find((item) => item.id === "mgmt.pkg")
              if (status?.status === "failed") return undefined
              yield* Effect.sleep("10 millis")
            }
            return yield* Effect.fail(new Error("management registration change was not detected"))
          })
          const failed = managedPackages.statuses().find((item) => item.id === "mgmt.pkg")
          expect(failed?.status).toBe("failed")
          expect(failed?.error).toContain("management_registration_changed")
          expect(failed?.registrationID).toBeUndefined()
          expect(failed?.methods).toBeUndefined()

          // Old binding is rejected before dispatch; no handler runs.
          const stale = yield* rpc.call("mgmt.rpc", "ping", {}, guard).pipe(Effect.flip)
          expect(stale.type).toBe("rpc.stale_target")
          expect(yield* Effect.promise(() => Bun.file(directory.path + "/called").text())).toBe("1")
        }).pipe(
          Effect.scoped,
          Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(directory.path) }))),
        )
      }),
  )

  it.live("marks a managed package failed when its declared management RPC is not registered", () =>
    Effect.gen(function* () {
      const directory = yield* tmpdirScoped()
      const entry = yield* Effect.promise(() =>
        writePlugin(directory.path, "unregistered", pluginSource({ rpcID: "mgmt.rpc", register: false })),
      )
      const locations = yield* LocationServiceMap.Service
      yield* Effect.gen(function* () {
        const plugins = yield* Plugin.Service
        const managedPackages = yield* ManagedPackages.Service
        yield* plugins.awaitActivation
        yield* managedPackages.select("mgmt.pkg", {
          id: "mgmt.pkg",
          version: "1.0.0",
          digest: "b".repeat(64),
          serverID: "mgmt.server",
          entryPath: entry,
          activationNonce: "nonce-2",
          managementRpc: "mgmt.rpc",
          current: () => true,
        })
        yield* Effect.gen(function* () {
          for (let attempt = 0; attempt < 200; attempt++) {
            const status = managedPackages.statuses().find((item) => item.id === "mgmt.pkg")
            if (status?.status === "failed") return undefined
            yield* Effect.sleep("10 millis")
          }
          return yield* Effect.fail(new Error("missing management RPC did not fail the package"))
        })
        const failed = managedPackages.statuses().find((item) => item.id === "mgmt.pkg")
        expect(failed?.status).toBe("failed")
        expect(failed?.error).toContain("Declared management RPC is not registered")
        expect(failed?.registrationID).toBeUndefined()
      }).pipe(
        Effect.scoped,
        Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(directory.path) }))),
      )
    }),
  )
})
