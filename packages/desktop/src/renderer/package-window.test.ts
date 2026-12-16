import { expect, test } from "bun:test"
import { Schema } from "effect"
import { LocalPackage } from "@omnixa/schema/local-package"
import { createPackageWindow } from "./package-window"

const target = { directory: "/a", server: "http://127.0.0.1:4040", instance: "first" }
const release = {
  id: "sample",
  version: "1",
  digest: "a".repeat(64),
  name: "Reader",
  capabilities: ["window.session.compose"],
}
const selection = { enabled: true, selected: release }
const operation = { ...release, action: "enable" as const }
function receipt(directory = "/a") {
  const location = { directory, project: { id: "test", directory, canonical: directory } }
  return Schema.decodeUnknownSync(LocalPackage.Receipt)({
    instance: target.instance,
    location,
    packages: [selection],
    desktop: [selection],
    pending: [],
    active: [release.digest],
    entry: { ...release, location, source: "not evaluated", profile: "reader.yaml" },
  })
}

test("window readiness requires the owning host's acknowledgement and never exposes source to settings", async () => {
  const bridge = createPackageWindow()
  const enable = () => bridge.run({ ...target, operation }, async () => receipt())
  expect((await enable()).mounted).toEqual([])
  const off = bridge.onPackage(async () => false)
  expect((await enable()).mounted).toEqual([])
  off()
  const calls: string[] = []
  const dispose = bridge.onPackage(async (target, entry) => {
    calls.push(target.directory + (entry ? "+" : "-"))
    return true
  })
  expect(await enable()).not.toHaveProperty("entry")
  const list = () =>
    bridge.run({ ...target, operation: { action: "list" } }, async () => ({ ...receipt(), entry: undefined }))
  expect((await list()).mounted).toEqual([release.digest])
  expect(calls).toEqual(["/a+"])
  const other = { ...target, directory: "/b" }
  expect((await bridge.run({ ...other, operation }, async () => receipt("/b"))).mounted).toEqual([release.digest])
  bridge.revoke(target.instance, target.directory)
  expect((await list()).mounted).toEqual([])
  expect(calls).toEqual(["/a+", "/b+", "/a-"])
  bridge.revoke(target.instance)
  expect(calls).toEqual(["/a+", "/b+", "/a-", "/b-"])
  dispose()
})

test("withdrawal invalidates a late enable, during IPC and during renderer setup", async () => {
  for (const stage of ["ipc", "setup"]) {
    const bridge = createPackageWindow()
    const started = Promise.withResolvers<void>()
    const proceed = Promise.withResolvers<void>()
    const calls: string[] = []
    bridge.onPackage(async (_, entry) => {
      calls.push(entry ? "enable" : "disable")
      if (entry && stage === "setup") {
        started.resolve()
        await proceed.promise
      }
      return true
    })
    const task = bridge.run({ ...target, operation }, async () => {
      if (stage === "ipc") {
        started.resolve()
        await proceed.promise
      }
      return receipt()
    })
    await started.promise
    bridge.revoke(target.instance, target.directory)
    proceed.resolve()
    expect((await task).mounted).toEqual([])
    expect(calls).toEqual(stage === "ipc" ? [] : ["enable", "disable"])
  }
})

test("viewing a list, incomplete registration and wrong targets cannot invoke the window host", async () => {
  const bridge = createPackageWindow()
  let calls = 0
  bridge.onPackage(async () => {
    calls++
    return true
  })
  const status = receipt()
  for (const invalid of [
    receipt("/b"),
    { ...status, active: [] },
    { ...status, packages: [] },
    { ...status, instance: "other" },
  ]) {
    const result = await bridge.run({ ...target, operation }, async () => invalid)
    expect(result.mounted).toEqual([])
  }
  expect((await bridge.run({ ...target, operation: { action: "list" } }, async () => status)).mounted).toEqual([])
  expect(calls).toBe(0)
})

test("an older list cannot withdraw a later confirmed enable in the same window", async () => {
  const bridge = createPackageWindow()
  const calls: string[] = []
  bridge.onPackage(async (_, entry) => {
    calls.push(entry ? "enable" : "disable")
    return true
  })
  const deferred = Promise.withResolvers<LocalPackage.Receipt>()
  const list = { ...target, operation: { action: "list" as const } }
  const stale = bridge.run(list, () => deferred.promise)
  expect((await bridge.run({ ...target, operation }, async () => receipt())).mounted).toEqual([release.digest])
  deferred.resolve({ ...receipt(), active: [], entry: undefined })
  expect((await stale).mounted).toEqual([])
  expect((await bridge.run(list, async () => ({ ...receipt(), entry: undefined }))).mounted).toEqual([release.digest])
  expect(calls).toEqual(["enable"])
})

test("an unrelated document operation does not invalidate a pending composer acknowledgement", async () => {
  const bridge = createPackageWindow()
  const mount = Promise.withResolvers<boolean>()
  const started = Promise.withResolvers<void>()
  bridge.onPackage(async () => {
    started.resolve()
    return mount.promise
  })
  const activating = bridge.run({ ...target, operation }, async () => receipt())
  await started.promise
  const document = { action: "disable" as const, id: "skill", version: "2", digest: "b".repeat(64) }
  await bridge.run({ ...target, operation: document }, async () => ({ ...receipt(), entry: undefined }))
  mount.resolve(true)
  expect((await activating).mounted).toEqual([release.digest])
})

test("two managed plugins coexist on the same project and single-package revoke leaves the other mounted", async () => {
  const bridge = createPackageWindow()
  const events: string[] = []
  bridge.onPackage(async (_target, entry, packageID) => {
    events.push(entry ? `mount:${entry.id}:${entry.digest.slice(0, 4)}` : `unmount:${packageID ?? "all"}`)
    return true
  })
  const poolRelease = { ...release, id: "demo.pool", digest: "a".repeat(64) }
  const otherRelease = { ...release, id: "demo.other", digest: "b".repeat(64) }
  const location = { directory: "/a", project: { id: "test", directory: "/a", canonical: "/a" } }
  const makeReceipt = (selected: (typeof release)[], entryRelease?: typeof release): LocalPackage.Receipt =>
    Schema.decodeUnknownSync(LocalPackage.Receipt)({
      instance: target.instance,
      location,
      packages: selected.map((item) => ({ enabled: true, selected: item })),
      desktop: selected.map((item) => ({ enabled: true, selected: item })),
      pending: [],
      active: selected.map((item) => item.digest),
      ...(entryRelease ? { entry: { ...entryRelease, location, source: "ok", profile: "reader.yaml" } } : {}),
    })

  const first = await bridge.run({ ...target, operation: { ...poolRelease, action: "enable" } }, async () =>
    makeReceipt([poolRelease], poolRelease),
  )
  expect(first.mounted).toEqual([poolRelease.digest])

  const second = await bridge.run({ ...target, operation: { ...otherRelease, action: "enable" } }, async () =>
    makeReceipt([poolRelease, otherRelease], otherRelease),
  )
  expect(second.mounted?.toSorted()).toEqual([poolRelease.digest, otherRelease.digest])

  const listed = await bridge.run({ ...target, operation: { action: "list" } }, async () =>
    makeReceipt([poolRelease, otherRelease]),
  )
  expect(listed.mounted?.toSorted()).toEqual([poolRelease.digest, otherRelease.digest])

  // Revoke only demo.pool; demo.other must stay mounted.
  bridge.revoke(target.instance, target.directory, "demo.pool")
  const afterRevoke = await bridge.run({ ...target, operation: { action: "list" } }, async () =>
    makeReceipt([otherRelease]),
  )
  expect(afterRevoke.mounted).toEqual([otherRelease.digest])
  expect(events).toEqual(["mount:demo.pool:aaaa", "mount:demo.other:bbbb", "unmount:demo.pool"])

  // Switch demo.other to v2 with a healthy window entry mounts v2.
  const otherV2 = { ...otherRelease, version: "2", digest: "c".repeat(64) }
  const switched = await bridge.run({ ...target, operation: { ...otherV2, action: "switch" } }, async () =>
    makeReceipt([otherV2], otherV2),
  )
  expect(switched.mounted).toEqual([otherV2.digest])
  expect(events).toContain("mount:demo.other:cccc")
})

test("switch revoke arriving before or after response keeps new release mounted while real disable still cancels", async () => {
  const location = { directory: "/a", project: { id: "test", directory: "/a", canonical: "/a" } }
  const pkgA = {
    id: "demo.pkg",
    version: "1.0.0",
    digest: "a".repeat(64),
    name: "Demo",
    capabilities: ["window.settings", "server.rpc"],
    management: { page: "demo.page", rpc: "demo.rpc" },
  }
  const pkgB = { ...pkgA, version: "2.0.0", digest: "b".repeat(64) }
  const other = { ...pkgA, id: "demo.other", version: "1.0.0", digest: "c".repeat(64) }

  for (const order of ["revoke-before-response", "response-before-revoke"] as const) {
    const win1 = createPackageWindow()
    const win2 = createPackageWindow()
    const events1: string[] = []
    const events2: string[] = []
    win1.onPackage(async (_t, entry, pkgID) => {
      events1.push(entry ? `mount:${entry.id}:${entry.version}` : `unmount:${pkgID}`)
      return true
    })
    win2.onPackage(async (_t, entry, pkgID) => {
      events2.push(entry ? `mount:${entry.id}:${entry.version}` : `unmount:${pkgID}`)
      return true
    })

    const mk = (rows: (typeof pkgA)[], gens: Record<string, string>, entryPkg?: typeof pkgA): LocalPackage.Receipt =>
      Schema.decodeUnknownSync(LocalPackage.Receipt)({
        instance: target.instance,
        location,
        packages: rows.map((selected) => ({ enabled: true, selected })),
        desktop: rows.map((selected) => ({ enabled: true, selected })),
        pending: [],
        active: rows.map((selected) => selected.digest),
        serverPackages: rows.map((selected) => ({
          id: selected.id,
          serverID: `${selected.id}.srv`,
          digest: selected.digest,
          status: "active",
          activationGeneration: gens[selected.id],
        })),
        ...(entryPkg
          ? {
              entry: {
                ...entryPkg,
                location,
                source: "ok",
                serverID: `${entryPkg.id}.srv`,
                activationGeneration: gens[entryPkg.id],
              },
            }
          : {}),
      })

    // Mount A and coexisting plugin C in win1, and mount A in win2.
    await win1.run({ ...target, operation: { ...pkgA, action: "enable" } }, async () =>
      mk([pkgA], { "demo.pkg": "gen1" }, pkgA),
    )
    await win1.run({ ...target, operation: { ...other, action: "enable" } }, async () =>
      mk([pkgA, other], { "demo.pkg": "gen1", "demo.other": "genO" }, other),
    )
    await win2.run({ ...target, operation: { ...pkgA, action: "enable" } }, async () =>
      mk([pkgA, other], { "demo.pkg": "gen1", "demo.other": "genO" }, pkgA),
    )

    // Switch A -> B: revoke is scoped to A's digest.
    const switched = await win1.run({ ...target, operation: { ...pkgB, action: "switch" } }, async () => {
      if (order === "revoke-before-response") {
        win1.revoke(target.instance, target.directory, pkgA.id, pkgA.digest)
        win2.revoke(target.instance, target.directory, pkgA.id, pkgA.digest)
      }
      return mk([pkgB, other], { "demo.pkg": "gen2", "demo.other": "genO" }, pkgB)
    })
    if (order === "response-before-revoke") {
      win1.revoke(target.instance, target.directory, pkgA.id, pkgA.digest)
      win2.revoke(target.instance, target.directory, pkgA.id, pkgA.digest)
    }

    expect(switched.mounted?.toSorted()).toEqual([pkgB.digest, other.digest].toSorted())
    const listedWin1 = await win1.run({ ...target, operation: { action: "list" } }, async () =>
      mk([pkgB, other], { "demo.pkg": "gen2", "demo.other": "genO" }),
    )
    expect(listedWin1.mounted?.toSorted()).toEqual([pkgB.digest, other.digest].toSorted())
    // Window 2 had A mounted; scoped revoke withdrew A cleanly.
    const listedWin2 = await win2.run({ ...target, operation: { action: "list" } }, async () =>
      mk([pkgB, other], { "demo.pkg": "gen2", "demo.other": "genO" }),
    )
    expect(listedWin2.mounted).toEqual([])
    expect(events2).toEqual(["mount:demo.pkg:1.0.0", "unmount:demo.pkg"])
  }

  // Real disable (unscoped revoke without digest) during in-flight switch MUST still cancel B.
  const win = createPackageWindow()
  let mountCalls = 0
  win.onPackage(async (_t, entry) => {
    if (entry) mountCalls++
    return true
  })
  const cancelled = await win.run({ ...target, operation: { ...pkgB, action: "switch" } }, async () => {
    win.revoke(target.instance, target.directory, pkgB.id)
    return Schema.decodeUnknownSync(LocalPackage.Receipt)({
      instance: target.instance,
      location,
      packages: [{ enabled: true, selected: pkgB }],
      desktop: [{ enabled: true, selected: pkgB }],
      pending: [],
      active: [pkgB.digest],
      serverPackages: [
        { id: pkgB.id, serverID: "demo.pkg.srv", digest: pkgB.digest, status: "active", activationGeneration: "gen2" },
      ],
      entry: { ...pkgB, location, source: "ok", serverID: "demo.pkg.srv", activationGeneration: "gen2" },
    })
  })
  expect(cancelled.mounted).toEqual([])
  expect(mountCalls).toBe(0)
})

test("window binding tracks server activationGeneration per target and withdraws stale mount after backend restart", async () => {
  const locA = { directory: "/proj-a", project: { id: "pa", directory: "/proj-a", canonical: "/proj-a" } }
  const locB = { directory: "/proj-b", project: { id: "pb", directory: "/proj-b", canonical: "/proj-b" } }
  const targetA = { ...target, directory: "/proj-a" }
  const targetB = { ...target, directory: "/proj-b" }
  const pkg = {
    id: "demo.pkg",
    version: "1.0.0",
    digest: "d".repeat(64),
    name: "Demo",
    capabilities: ["window.settings", "server.rpc"],
    management: { page: "demo.page", rpc: "demo.rpc" },
  }

  const bridge = createPackageWindow()
  const generations = new Map<string, string | undefined>()
  bridge.onPackage(async (t, entry) => {
    generations.set(t.directory, entry?.activationGeneration)
    return true
  })

  const mk = (loc: typeof locA, gen: string, withEntry = false): LocalPackage.Receipt =>
    Schema.decodeUnknownSync(LocalPackage.Receipt)({
      instance: target.instance,
      location: loc,
      packages: [{ enabled: true, selected: pkg }],
      desktop: [{ enabled: true, selected: pkg }],
      pending: [],
      active: [pkg.digest],
      serverPackages: [
        { id: pkg.id, serverID: "demo.srv", digest: pkg.digest, status: "active", activationGeneration: gen },
      ],
      ...(withEntry
        ? { entry: { ...pkg, location: loc, source: "ok", serverID: "demo.srv", activationGeneration: gen } }
        : {}),
    })

  // Enable on project A (gen1) and project B (genB) simultaneously.
  expect(
    (await bridge.run({ ...targetA, operation: { ...pkg, action: "enable" } }, async () => mk(locA, "gen1", true)))
      .mounted,
  ).toEqual([pkg.digest])
  expect(
    (await bridge.run({ ...targetB, operation: { ...pkg, action: "enable" } }, async () => mk(locB, "genB", true)))
      .mounted,
  ).toEqual([pkg.digest])

  // List on project A with matching gen1 -> stays mounted.
  expect(
    (await bridge.run({ ...targetA, operation: { action: "list" } }, async () => mk(locA, "gen1"))).mounted,
  ).toEqual([pkg.digest])

  // Backend restarts on project A -> gen2. Stale gen1 mount must withdraw on project A while project B stays mounted!
  expect(
    (await bridge.run({ ...targetA, operation: { action: "list" } }, async () => mk(locA, "gen2"))).mounted,
  ).toEqual([])
  expect(generations.get("/proj-a")).toBeUndefined()
  expect(
    (await bridge.run({ ...targetB, operation: { action: "list" } }, async () => mk(locB, "genB"))).mounted,
  ).toEqual([pkg.digest])
  expect(generations.get("/proj-b")).toBe("genB")

  // Re-enable on project A with gen2 -> remounts cleanly.
  expect(
    (await bridge.run({ ...targetA, operation: { ...pkg, action: "enable" } }, async () => mk(locA, "gen2", true)))
      .mounted,
  ).toEqual([pkg.digest])
  expect(generations.get("/proj-a")).toBe("gen2")
})

test("two-phase window acknowledgement finishes pending on success and preserves error on receiver failure", async () => {
  const location = { directory: "/a", project: { id: "test", directory: "/a", canonical: "/a" } }
  const pkg = {
    id: "demo.pkg",
    version: "2.0.0",
    digest: "e".repeat(64),
    name: "Demo",
    capabilities: ["window.settings", "server.rpc"],
    management: { page: "demo.page", rpc: "demo.rpc" },
  }
  const pendingCmd = Schema.decodeUnknownSync(LocalPackage.Command)({
    id: pkg.id,
    version: pkg.version,
    digest: pkg.digest,
    action: "switch",
    operation: "op-123",
    window: 1,
    port: 1,
    confirmed: 1000,
    location,
    before: null,
    phase: "window",
  })
  const acks: Array<{ ok: boolean; error?: string }> = []
  const bridge = createPackageWindow({
    confirmWindow: async (input) => {
      acks.push({ ok: input.ok, error: input.error })
      return input.ok ? { ok: true, pending: [] } : { ok: false, pending: [{ ...pendingCmd, error: input.error }] }
    },
  })
  let shouldSucceed = false
  bridge.onPackage(async () => {
    if (!shouldSucceed) throw new Error("mount_exploded")
    return true
  })

  const makeReceipt = (): LocalPackage.Receipt =>
    Schema.decodeUnknownSync(LocalPackage.Receipt)({
      instance: target.instance,
      location,
      packages: [{ enabled: true, selected: pkg }],
      desktop: [{ enabled: true, selected: pkg }],
      pending: [pendingCmd],
      active: [pkg.digest],
      serverPackages: [
        { id: pkg.id, serverID: "demo.srv", digest: pkg.digest, status: "active", activationGeneration: "gen2" },
      ],
      entry: {
        ...pkg,
        location,
        source: "ok",
        serverID: "demo.srv",
        activationGeneration: "gen2",
        operation: "op-123",
      },
    })

  // Receiver throws -> mounted is empty, pending preserved with error.
  const failed = await bridge.run({ ...target, operation: { ...pkg, action: "switch" } }, async () => makeReceipt())
  expect(failed.mounted).toEqual([])
  expect(failed.pending).toMatchObject([{ operation: "op-123", phase: "window", error: "mount_exploded" }])

  // Receiver succeeds -> confirmWindow finishes pending, mounted reports digest.
  shouldSucceed = true
  const succeeded = await bridge.run({ ...target, operation: { ...pkg, action: "switch" } }, async () => makeReceipt())
  expect(succeeded.mounted).toEqual([pkg.digest])
  expect(succeeded.pending).toEqual([])
  expect(acks).toEqual([
    { ok: false, error: "mount_exploded" },
    { ok: true, error: undefined },
  ])
})

test("stale confirmWindow(true) and confirmWindow(false) replies never withdraw a newer active mount", async () => {
  const location = { directory: "/a", project: { id: "test", directory: "/a", canonical: "/a" } }
  const pkg = {
    id: "demo.pkg",
    version: "1.0.0",
    digest: "f".repeat(64),
    name: "Demo",
    capabilities: ["window.settings", "server.rpc"],
    management: { page: "demo.page", rpc: "demo.rpc" },
  }
  const makePending = (op: string) =>
    Schema.decodeUnknownSync(LocalPackage.Command)({
      id: pkg.id,
      version: pkg.version,
      digest: pkg.digest,
      action: "enable",
      operation: op,
      window: 1,
      port: 1,
      confirmed: 1000,
      location,
      before: null,
      phase: "window",
    })
  const makeReceipt = (op: string, attempt: string): LocalPackage.Receipt =>
    Schema.decodeUnknownSync(LocalPackage.Receipt)({
      instance: target.instance,
      location,
      packages: [{ enabled: true, selected: pkg }],
      desktop: [{ enabled: true, selected: pkg }],
      pending: [makePending(op)],
      active: [pkg.digest],
      serverPackages: [
        { id: pkg.id, serverID: "demo.srv", digest: pkg.digest, status: "active", activationGeneration: "gen1" },
      ],
      entry: {
        ...pkg,
        location,
        source: "ok",
        serverID: "demo.srv",
        activationGeneration: "gen1",
        operation: op,
        attempt,
      },
    })

  // Scenario 1: Mount 1 awaits confirmWindow(true) while Mount 2 supersedes and succeeds.
  const hold1 = Promise.withResolvers<{ ok: boolean; pending: LocalPackage.Command[] }>()
  const withdraws: string[] = []
  const bridge1 = createPackageWindow({
    confirmWindow: async (input) => {
      if (input.attempt === "att-1") return hold1.promise
      return { ok: true, pending: [] }
    },
  })
  bridge1.onPackage(async (_t, entry, id) => {
    if (!entry) withdraws.push(id ?? "all")
    return true
  })

  const run1 = bridge1.run({ ...target, operation: { ...pkg, action: "enable" } }, async () =>
    makeReceipt("op-1", "att-1"),
  )
  await Promise.resolve()
  await Promise.resolve()
  const run2 = await bridge1.run({ ...target, operation: { ...pkg, action: "enable" } }, async () =>
    makeReceipt("op-1", "att-2"),
  )
  expect(run2.mounted).toEqual([pkg.digest])
  hold1.resolve({ ok: false, pending: [makePending("op-1")] })
  await run1
  expect(withdraws).toEqual([])

  // Scenario 2: Mount 1 fails (!ready) and awaits confirmWindow(false) while Mount 2 supersedes and succeeds.
  const holdFail = Promise.withResolvers<{ ok: boolean; pending: LocalPackage.Command[] }>()
  const withdraws2: string[] = []
  let receiverShouldFail = true
  const bridge2 = createPackageWindow({
    confirmWindow: async (input) => {
      if (input.attempt === "att-fail") return holdFail.promise
      return { ok: true, pending: [] }
    },
  })
  bridge2.onPackage(async (_t, entry, id) => {
    if (!entry) {
      withdraws2.push(id ?? "all")
      return true
    }
    if (receiverShouldFail) return false
    return true
  })

  const failRun = bridge2.run({ ...target, operation: { ...pkg, action: "enable" } }, async () =>
    makeReceipt("op-2", "att-fail"),
  )
  await Promise.resolve()
  await Promise.resolve()
  receiverShouldFail = false
  const okRun = await bridge2.run({ ...target, operation: { ...pkg, action: "enable" } }, async () =>
    makeReceipt("op-2", "att-ok"),
  )
  expect(okRun.mounted).toEqual([pkg.digest])
  holdFail.resolve({ ok: false, pending: [makePending("op-2")] })
  await failRun
  expect(withdraws2).toEqual([])
})

test("failed replaceWindow switch clears previous project binding so package-window stays in sync with host", async () => {
  const locA = { directory: "/proj-a", project: { id: "pa", directory: "/proj-a", canonical: "/proj-a" } }
  const locB = { directory: "/proj-b", project: { id: "pb", directory: "/proj-b", canonical: "/proj-b" } }
  const targetA = { server: "http://127.0.0.1:4096", instance: "inst-1", directory: "/proj-a" }
  const targetB = { server: "http://127.0.0.1:4096", instance: "inst-1", directory: "/proj-b" }
  const v1 = {
    id: "demo.pkg",
    version: "1.0.0",
    digest: "1".repeat(64),
    name: "Demo",
    capabilities: ["window.settings"],
  }
  const v2 = {
    id: "demo.pkg",
    version: "2.0.0",
    digest: "2".repeat(64),
    name: "Demo",
    capabilities: ["window.settings"],
  }

  const bridge = createPackageWindow()
  bridge.onPackage(async (_t, entry) => {
    if (!entry) return true
    return entry.version === "1.0.0"
  })

  const receipt = (loc: typeof locA, rel: typeof v1, withEntry: boolean): LocalPackage.Receipt =>
    Schema.decodeUnknownSync(LocalPackage.Receipt)({
      instance: "inst-1",
      location: loc,
      packages: [{ enabled: true, selected: rel }],
      desktop: [{ enabled: true, selected: rel }],
      pending: [],
      active: [rel.digest],
      ...(withEntry ? { entry: { ...rel, location: loc, source: "ok" } } : {}),
    })

  // Mount v1 on project A.
  const mountedA = await bridge.run({ ...targetA, operation: { ...v1, action: "enable" } }, async () =>
    receipt(locA, v1, true),
  )
  expect(mountedA.mounted).toEqual([v1.digest])

  // Switch to v2 on project B with replaceWindow: true, but receiver fails (after managed-window unmounted v1).
  const failedB = await bridge.run(
    { ...targetB, operation: { ...v2, action: "enable", replaceWindow: true } },
    async () => receipt(locB, v2, true),
  )
  expect(failedB.mounted).toEqual([])
  expect(failedB.windowConflicts).toBeUndefined()

  // Project A list must no longer claim v1 is mounted!
  const listA = await bridge.run({ ...targetA, operation: { action: "list" } }, async () => receipt(locA, v1, false))
  expect(listA.mounted).toEqual([])
})

test("stale replaceWindow mount receipt arriving after newer project version succeeds never clears newer binding", async () => {
  const locA = { directory: "/proj-a", project: { id: "pa", directory: "/proj-a", canonical: "/proj-a" } }
  const locB = { directory: "/proj-b", project: { id: "pb", directory: "/proj-b", canonical: "/proj-b" } }
  const locC = { directory: "/proj-c", project: { id: "pc", directory: "/proj-c", canonical: "/proj-c" } }
  const targetA = { server: "http://127.0.0.1:4096", instance: "inst-1", directory: "/proj-a" }
  const targetB = { server: "http://127.0.0.1:4096", instance: "inst-1", directory: "/proj-b" }
  const targetC = { server: "http://127.0.0.1:4096", instance: "inst-1", directory: "/proj-c" }
  const v1 = {
    id: "demo.pkg",
    version: "1.0.0",
    digest: "1".repeat(64),
    name: "Demo",
    capabilities: ["window.settings"],
  }
  const v2 = {
    id: "demo.pkg",
    version: "2.0.0",
    digest: "2".repeat(64),
    name: "Demo",
    capabilities: ["window.settings"],
  }
  const v3 = {
    id: "demo.pkg",
    version: "3.0.0",
    digest: "3".repeat(64),
    name: "Demo",
    capabilities: ["window.settings"],
  }

  const holdB = Promise.withResolvers<boolean>()
  const bridge = createPackageWindow()
  bridge.onPackage(async (_t, entry) => {
    if (!entry) return true
    if (entry.version === "2.0.0") return holdB.promise
    return true
  })

  const receipt = (loc: typeof locA, rel: typeof v1, withEntry: boolean): LocalPackage.Receipt =>
    Schema.decodeUnknownSync(LocalPackage.Receipt)({
      instance: "inst-1",
      location: loc,
      packages: [{ enabled: true, selected: rel }],
      desktop: [{ enabled: true, selected: rel }],
      pending: [],
      active: [rel.digest],
      ...(withEntry ? { entry: { ...rel, location: loc, source: "ok" } } : {}),
    })

  // 1. Mount v1 on project A.
  const mountedA = await bridge.run({ ...targetA, operation: { ...v1, action: "enable" } }, async () =>
    receipt(locA, v1, true),
  )
  expect(mountedA.mounted).toEqual([v1.digest])

  // 2. Start replaceWindow switch to v2 on project B, paused inside receiver.
  const staleSwitchB = bridge.run(
    { ...targetB, operation: { ...v2, action: "enable", replaceWindow: true } },
    async () => receipt(locB, v2, true),
  )
  await Promise.resolve()
  await Promise.resolve()

  // 3. Project C supersedes with replaceWindow switch to v3 and completes first.
  const mountedC = await bridge.run(
    { ...targetC, operation: { ...v3, action: "enable", replaceWindow: true } },
    async () => receipt(locC, v3, true),
  )
  expect(mountedC.mounted).toEqual([v3.digest])

  // 4. Stale project B mount receipt finally resolves late.
  holdB.resolve(true)
  const lateB = await staleSwitchB
  expect(lateB.mounted).toEqual([])

  // 5. Project C's v3 binding MUST still be intact!
  const listC = await bridge.run({ ...targetC, operation: { action: "list" } }, async () => receipt(locC, v3, false))
  expect(listC.mounted).toEqual([v3.digest])

  // 6. Same protection when Project C supersedes via plain enable (without replaceWindow: true) while B is in flight.
  const holdB2 = Promise.withResolvers<boolean>()
  const bridge2 = createPackageWindow()
  bridge2.onPackage(async (_t, entry) => {
    if (!entry) return true
    if (entry.version === "2.0.0") return holdB2.promise
    return true
  })
  const staleSwitchB2 = bridge2.run(
    { ...targetB, operation: { ...v2, action: "enable", replaceWindow: true } },
    async () => receipt(locB, v2, true),
  )
  await Promise.resolve()
  await Promise.resolve()
  const mountedC2 = await bridge2.run({ ...targetC, operation: { ...v3, action: "enable" } }, async () =>
    receipt(locC, v3, true),
  )
  expect(mountedC2.mounted).toEqual([v3.digest])
  holdB2.resolve(true)
  expect((await staleSwitchB2).mounted).toEqual([])
  const listC2 = await bridge2.run({ ...targetC, operation: { action: "list" } }, async () => receipt(locC, v3, false))
  expect(listC2.mounted).toEqual([v3.digest])
})

test("failed concurrent mount never invalidates in-flight mount and superseded late mount withdraws and reports failure", async () => {
  const locA = { directory: "/proj-a", project: { id: "pa", directory: "/proj-a", canonical: "/proj-a" } }
  const locB = { directory: "/proj-b", project: { id: "pb", directory: "/proj-b", canonical: "/proj-b" } }
  const locC = { directory: "/proj-c", project: { id: "pc", directory: "/proj-c", canonical: "/proj-c" } }
  const targetA = { server: "http://127.0.0.1:4096", instance: "inst-1", directory: "/proj-a" }
  const targetB = { server: "http://127.0.0.1:4096", instance: "inst-1", directory: "/proj-b" }
  const targetC = { server: "http://127.0.0.1:4096", instance: "inst-1", directory: "/proj-c" }
  const v1 = {
    id: "demo.pkg",
    version: "1.0.0",
    digest: "1".repeat(64),
    name: "Demo",
    capabilities: ["window.settings"],
  }
  const v2 = {
    id: "demo.pkg",
    version: "2.0.0",
    digest: "2".repeat(64),
    name: "Demo",
    capabilities: ["window.settings"],
  }
  const v3 = {
    id: "demo.pkg",
    version: "3.0.0",
    digest: "3".repeat(64),
    name: "Demo",
    capabilities: ["window.settings"],
  }

  const makeReceipt = (
    loc: typeof locA,
    rel: typeof v1,
    withEntry: boolean,
    op?: { operation: string; attempt: string },
  ): LocalPackage.Receipt =>
    Schema.decodeUnknownSync(LocalPackage.Receipt)({
      instance: "inst-1",
      location: loc,
      packages: [{ enabled: true, selected: rel }],
      desktop: [{ enabled: true, selected: rel }],
      pending: op
        ? [
            {
              id: rel.id,
              version: rel.version,
              digest: rel.digest,
              action: "enable",
              operation: op.operation,
              window: 1,
              port: 1,
              confirmed: 1,
              location: loc,
              before: null,
              phase: "window",
            },
          ]
        : [],
      active: [rel.digest],
      ...(withEntry ? { entry: { ...rel, location: loc, source: "ok", ...(op ?? {}) } } : {}),
    })

  // Case 1: Project A (v1) is in flight; Project B (v2, without replaceWindow) fails in receiver.
  // Failed B must NOT poison packageVersion or invalidate A when A succeeds.
  const holdA = Promise.withResolvers<boolean>()
  const bridge1 = createPackageWindow()
  bridge1.onPackage(async (_t, entry) => {
    if (!entry) return true
    if (entry.version === "1.0.0") return holdA.promise
    return false
  })
  const runA = bridge1.run({ ...targetA, operation: { ...v1, action: "enable" } }, async () =>
    makeReceipt(locA, v1, true),
  )
  await Promise.resolve()
  await Promise.resolve()
  const failedB = await bridge1.run({ ...targetB, operation: { ...v2, action: "enable" } }, async () =>
    makeReceipt(locB, v2, true),
  )
  expect(failedB.mounted).toEqual([])
  holdA.resolve(true)
  const mountedA = await runA
  expect(mountedA.mounted).toEqual([v1.digest])

  // Case 2: Superseded late mount (with needsConfirm) withdraws its own orphaned contribution and sends confirmWindow(false).
  const holdB = Promise.withResolvers<boolean>()
  const withdrawnDirs: string[] = []
  const confirms: Array<{ directory: string; ok: boolean; error?: string }> = []
  const bridge2 = createPackageWindow({
    confirmWindow: async (input) => {
      confirms.push({ directory: input.directory, ok: input.ok, error: input.error })
      return { ok: input.ok, pending: [] }
    },
  })
  bridge2.onPackage(async (target, entry) => {
    if (!entry) {
      withdrawnDirs.push(target.directory)
      return true
    }
    if (entry.version === "2.0.0") return holdB.promise
    return true
  })

  const lateBRun = bridge2.run({ ...targetB, operation: { ...v2, action: "enable", replaceWindow: true } }, async () =>
    makeReceipt(locB, v2, true, { operation: "op-b", attempt: "att-b" }),
  )
  await Promise.resolve()
  await Promise.resolve()

  const mountedC = await bridge2.run({ ...targetC, operation: { ...v3, action: "enable" } }, async () =>
    makeReceipt(locC, v3, true, { operation: "op-c", attempt: "att-c" }),
  )
  expect(mountedC.mounted).toEqual([v3.digest])

  holdB.resolve(true)
  const lateB = await lateBRun
  expect(lateB.mounted).toEqual([])
  expect(withdrawnDirs).toEqual(["/proj-b"])
  expect(confirms).toContainEqual({ directory: "/proj-b", ok: false, error: "window_mount_superseded" })

  const listC = await bridge2.run({ ...targetC, operation: { action: "list" } }, async () =>
    makeReceipt(locC, v3, false),
  )
  expect(listC.mounted).toEqual([v3.digest])
})
