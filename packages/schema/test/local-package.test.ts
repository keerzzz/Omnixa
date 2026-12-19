import { describe, expect, test } from "bun:test"
import { Option, Schema } from "effect"
import { LocalPackage } from "../src/local-package.js"

const digest = "a".repeat(64)

describe("LocalPackage management decoupling and activation snapshot", () => {
  test("Management accepts rpc-only declarations and keeps optional page omitted from encoded output", () => {
    const decode = Schema.decodeUnknownOption(LocalPackage.Management)
    const rpcOnly = decode({ rpc: "acme.pool.rpc" })
    expect(Option.isSome(rpcOnly)).toBe(true)
    if (Option.isSome(rpcOnly))
      expect(Schema.encodeSync(LocalPackage.Management)(rpcOnly.value)).toEqual({ rpc: "acme.pool.rpc" })

    const withPage = decode({ rpc: "acme.pool.rpc", page: "acme.pool.page" })
    expect(Option.isSome(withPage)).toBe(true)
    if (Option.isSome(withPage))
      expect(Schema.encodeSync(LocalPackage.Management)(withPage.value)).toEqual({
        rpc: "acme.pool.rpc",
        page: "acme.pool.page",
      })
    expect(Option.isNone(decode({ page: "acme.pool.page" }))).toBe(true)
  })

  test("Release and Window management carry optional page while BindingRequest stays a minimal read-only request", () => {
    const release = Schema.decodeUnknownSync(LocalPackage.Release)({
      id: "acme.pool",
      name: "Acme Pool",
      version: "1.0.0",
      digest,
      capabilities: ["server.rpc"],
      management: { rpc: "acme.pool.rpc" },
    })
    expect(release.management).toEqual({ rpc: "acme.pool.rpc" })
    const encoded = Schema.encodeSync(LocalPackage.Release)(release)
    expect(encoded.management).toEqual({ rpc: "acme.pool.rpc" })
    expect(encoded.management).not.toHaveProperty("page")

    const window = Schema.decodeUnknownSync(LocalPackage.Window)({
      id: "acme.pool",
      version: "1.0.0",
      digest,
      location: { directory: "/workspace", project: { id: "p", directory: "/workspace", canonical: "/workspace" } },
      source: "e30=",
      management: { rpc: "acme.pool.rpc", page: "acme.pool.page" },
    })
    expect(window.management).toEqual({ rpc: "acme.pool.rpc", page: "acme.pool.page" })

    expect(
      Schema.decodeUnknownSync(LocalPackage.BindingRequest)({ directory: "/workspace", instance: "instance-1" }),
    ).toEqual({ directory: "/workspace", instance: "instance-1" })
    expect(
      Option.isNone(
        Schema.decodeUnknownOption(LocalPackage.BindingRequest, { onExcessProperty: "error" })({
          directory: "/workspace",
          instance: "i",
          extra: 1,
        }),
      ),
    ).toBe(true)
  })

  test("ServerPackageState encodes optional registration snapshot fields only when present", () => {
    const base = { id: "acme.pool", serverID: "acme.pool.server", digest, status: "active" as const }
    const bare = Schema.decodeUnknownSync(LocalPackage.ServerPackageState)(base)
    expect(Schema.encodeSync(LocalPackage.ServerPackageState)(bare)).toEqual(base)

    const snapshot = Schema.decodeUnknownSync(LocalPackage.ServerPackageState)({
      ...base,
      activationGeneration: "act_1",
      registrationID: "reg_1",
      managementRpc: "acme.pool.rpc",
      methods: ["listAccounts", "refreshBalance"],
    })
    expect(Schema.encodeSync(LocalPackage.ServerPackageState)(snapshot)).toEqual({
      ...base,
      activationGeneration: "act_1",
      registrationID: "reg_1",
      managementRpc: "acme.pool.rpc",
      methods: ["listAccounts", "refreshBalance"],
    })
  })
})
