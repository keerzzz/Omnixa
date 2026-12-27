import { DatabaseSync } from "node:sqlite"
import { randomUUID } from "node:crypto"
import { rename, symlink } from "node:fs/promises"
import { expect } from "bun:test"
import { PackageStore } from "@omnixa/plugin/package-store"
import { managementReadProof, packageProof } from "@omnixa/plugin/package-grant"
import { grantLeaseManagementRead, grantManagementRead } from "../src/management-read"
import type { ManagementReadLease } from "../src/management-read"
import { grantPackages } from "../src/package-grant"
import { LocalPackage } from "@omnixa/schema/local-package"
import { Watcher } from "@omnixa/core/filesystem/watcher"
import { ManagedPackages } from "@omnixa/core/plugin/managed-packages"
import { Rpc } from "@omnixa/core/rpc"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { Plugin } from "@omnixa/core/plugin"
import { Context, Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { it } from "../../core/test/lib/effect"
import { AssetHttpFixture } from "./fixture/asset-http"

const fixture = {
  prefix: "omnixa-local-package-binding-",
  assetDirectory: ".omnixa/skills",
  model: Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("test-model") }),
  files: [],
}

const setupBinding = Effect.fnUntraced(function* () {
  const db = new DatabaseSync(":memory:")
  yield* Effect.addFinalizer(() => Effect.sync(() => db.close()))
  const store = new PackageStore(db, "test")
  const managementReads: ReturnType<typeof grantManagementRead>[] = []
  const packageGrants: ReturnType<typeof grantPackages>[] = []
  const test = yield* AssetHttpFixture.setup({
    ...fixture,
    packages: (directory) => {
      const grant = grantPackages([directory], store)
      packageGrants.push(grant)
      return grant
    },
    management: () => {
      const grant = grantManagementRead(packageGrants[0].handoff, store)
      managementReads.push(grant)
      return grant
    },
  })
  const management = managementReads[0]
  const instance = management.handoff.instance
  const base = { instance, directory: test.directory }
  const request = (
    body: LocalPackage.BindingRequest,
    options: {
      proof?: string
      authenticated?: boolean
      route?: string
      headers?: Record<string, string>
    } = {},
  ) =>
    Effect.promise(() =>
      test.handler(
        new Request(options.route ?? "http://omnixa.local/api/local-package-binding", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(options.authenticated === false ? {} : { authorization: `Basic ${btoa("omnixa:secret")}` }),
            ...(options.proof === undefined ? {} : { "x-omnixa-management-proof": options.proof }),
            ...options.headers,
          },
          body: JSON.stringify(body),
        }),
      ),
    )
  return { test, store, management, packageGrant: packageGrants[0], instance, base, request }
})

it.live("ordinary authenticated sessions cannot read the management binding view", () =>
  Effect.gen(function* () {
    const f = yield* setupBinding()
    const valid = managementReadProof(f.management.handoff.key, f.base)
    expect((yield* f.request(f.base, { authenticated: false })).status).toBe(401)
    expect((yield* f.request(f.base)).status).toBe(401)
    expect((yield* f.request(f.base, { proof: "ordinary" })).status).toBe(401)
    expect((yield* f.request({ ...f.base, instance: randomUUID() }, { proof: valid })).status).toBe(401)
    expect((yield* f.request({ ...f.base, directory: f.test.other }, { proof: valid })).status).toBe(401)
    // The write grant proof is independent from the management read proof.
    expect((yield* f.request(f.base, { proof: "a".repeat(64) })).status).toBe(401)
  }),
)

it.live(
  "management read authorization is independent from the write endpoint and rejects query or target override",
  () =>
    Effect.gen(function* () {
      const f = yield* setupBinding()
      const valid = managementReadProof(f.management.handoff.key, f.base)
      expect(
        (yield* f.request(f.base, {
          route:
            "http://omnixa.local/api/local-package-binding?location[directory]=" + encodeURIComponent(f.test.other),
          proof: valid,
        })).status,
      ).toBe(400)
      expect((yield* f.request(f.base, { proof: valid, headers: { "x-omnixa-directory": f.test.other } })).status).toBe(
        400,
      )
      expect((yield* f.request(f.base, { proof: valid, headers: { origin: "http://evil.example" } })).status).toBe(400)
      // The management read proof never authorizes the write endpoint.
      const write = yield* Effect.promise(() =>
        f.test.handler(
          new Request("http://omnixa.local/api/local-package", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Basic ${btoa("omnixa:secret")}`,
              "x-omnixa-package-proof": valid,
            },
            body: JSON.stringify({ ...f.base, command: undefined }),
          }),
        ),
      )
      expect(write.status).toBe(401)
      // The write proof never authorizes the binding view.
      const writeProof = packageProof(f.packageGrant.handoff.key, f.base)
      expect((yield* f.request(f.base, { proof: writeProof })).status).toBe(401)
    }),
)

it.live(
  "a valid management read proof returns the authoritative binding snapshot with managed registration identity",
  () =>
    Effect.gen(function* () {
      const f = yield* setupBinding()
      const managed = Context.get(f.test.local, ManagedPackages.Service)
      const rpc = Context.get(f.test.local, Rpc.Service)
      const definition = Rpc.define({
        id: "acme.pool.rpc",
        methods: { listAccounts: { input: Schema.Unknown, output: Schema.String } },
        events: {},
      })
      const guard = {
        packageID: "acme.pool",
        digest: "c".repeat(64),
        pluginID: "acme.pool.server",
        activationGeneration: "act-1",
      }
      const registered = yield* rpc.registerOwned(
        definition,
        { listAccounts: () => Effect.succeed("ok") },
        {
          pluginID: guard.pluginID,
          activationGeneration: guard.activationGeneration,
          active: () => true,
          managedPackage: { id: guard.packageID, digest: guard.digest, current: () => true },
        },
      )
      const snapshot = yield* rpc.recordManagedRegistration(definition.id, guard)
      if (typeof snapshot === "string") throw new Error("Expected an active registration, got " + snapshot)
      const state = {
        id: guard.packageID,
        serverID: guard.pluginID,
        digest: guard.digest,
        activationGeneration: guard.activationGeneration,
        registrationID: snapshot.registrationID,
        managementRpc: definition.id,
        methods: ["listAccounts"],
        status: "active" as const,
      }
      managed.setStatuses([state])
      const proof = managementReadProof(f.management.handoff.key, f.base)
      const response = yield* f.request(f.base, { proof })
      expect(response.status).toBe(200)
      const binding = Schema.decodeUnknownSync(LocalPackage.Inventory)(yield* Effect.promise(() => response.json()))
      expect(binding.instance).toBe(f.instance)
      expect(String(binding.location.directory)).toBe(f.test.directory)
      expect(binding.packages).toEqual([])
      expect(binding.serverPackages).toEqual([state])
      // The supervisor projection may still be active between a registry change and its next refresh.
      yield* registered.dispose
      const stale = yield* f.request(f.base, { proof })
      const after = Schema.decodeUnknownSync(LocalPackage.Inventory)(yield* Effect.promise(() => stale.json()))
      expect(after.serverPackages?.[0]).toMatchObject({
        status: "failed",
        error: "management_registration_changed: acme.pool.rpc",
      })
      expect(after.serverPackages?.[0]?.registrationID).toBeUndefined()
      expect(after.active).not.toContain(guard.digest)
      f.management.revoke()
      expect((yield* f.request(f.base, { proof })).status).toBe(401)
    }),
)

for (const change of ["lease replaced", "target replaced"] as const) {
  it.live("rejects a binding read invalidated while awaiting activation: " + change, () =>
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:")
      yield* Effect.addFinalizer(() => Effect.sync(() => db.close()))
      const store = new PackageStore(db, "test")
      const entered = yield* Deferred.make<void>()
      const lease: { current?: ManagementReadLease } = {}
      const instance = randomUUID()
      const oldKey = randomUUID()
      const test = yield* AssetHttpFixture.setup({
        ...fixture,
        // Native watches on project descendants can prevent the directory rename on Windows.
        watcher:
          change === "target replaced"
            ? Watcher.layer({ enabled: false }).pipe(Layer.provide(Watcher.nativeLayer))
            : undefined,
        management: (directory) => {
          lease.current = {
            instance,
            leaseID: randomUUID(),
            readKey: oldKey,
            directories: [directory],
            expiresAt: Date.now() + 60_000,
          }
          const authority = grantLeaseManagementRead({
            snapshot: () => ({ active: lease.current !== undefined, lease: lease.current }),
            store,
          })
          let verifiedPaths = 0
          return {
            ...authority,
            permitted(value) {
              const allowed = authority.permitted(value)
              // Observe the three successful entry checks before changing the lease or filesystem.
              if (allowed && ++verifiedPaths === 3) Deferred.doneUnsafe(entered, Effect.void)
              return allowed
            },
          }
        },
      })
      const plugins = Context.get(test.local, Plugin.Service)
      const release = yield* plugins.hold()
      const input = { instance, directory: test.directory }
      const proof = managementReadProof(oldKey, input)
      const reading = yield* Effect.promise(() =>
        test.handler(
          new Request("http://omnixa.local/api/local-package-binding", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Basic ${btoa("omnixa:secret")}`,
              "x-omnixa-management-proof": proof,
            },
            body: JSON.stringify(input),
          }),
        ),
      ).pipe(Effect.forkChild)
      yield* Deferred.await(entered)
      if (change === "lease replaced") {
        lease.current = {
          instance,
          leaseID: randomUUID(),
          readKey: randomUUID(),
          directories: [test.directory],
          expiresAt: Date.now() + 60_000,
        }
      }
      if (change === "target replaced") {
        yield* Effect.promise(async () => {
          await rename(test.directory, test.directory + ".old")
          await symlink(test.other, test.directory, process.platform === "win32" ? "junction" : "dir")
        })
      }
      yield* release
      const response = yield* Fiber.join(reading)
      expect(response.status).toBe(change === "lease replaced" ? 401 : 400)
    }),
  )
}
