import { expect, test } from "bun:test"
import { DatabaseSync } from "node:sqlite"
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createHash, randomUUID } from "node:crypto"
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { Schema } from "effect"
import { Location } from "@omnixa/schema/location"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { inspectArchive } from "@omnixa/plugin/package-archive"
import { PackageStore } from "@omnixa/plugin/package-store"
import { PackageDatabase } from "@omnixa/plugin/package-database"
import type { LifecycleCommand } from "@omnixa/plugin/package-lifecycle"
import { createPackageManager, PackageRefusal } from "./local-package"

const decode = Schema.decodeUnknownSync(Location.PublicInfo)

const target = decode({
  directory: "/approved/a",
  project: { id: "p", directory: "/approved", canonical: "/approved" },
})

const other = decode({ ...target, directory: "/approved/b" })

const channel = { instance: randomUUID(), server: "http://127.0.0.1:4111" }

const caller = { window: 1, port: 2 }

const file = "skills/notes/SKILL.md"

async function pack(version: string, body = "Read notes.") {
  const manifest = {
    schema: "omnixa.local-package/1",
    id: "notes",
    name: "Notes",
    version,
    hostVersion: "test",
    assets: [{ kind: "skill", path: file }],
    capabilities: ["asset.skill"],
  }

  const writer = new ZipWriter(new Uint8ArrayWriter())
  await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
  await writer.add(file, new TextReader(`---\nname: notes\n---\n${body}`))
  const source = await writer.close()

  return { id: manifest.id, version, digest: createHash("sha256").update(source).digest("hex"), source }
}

function pair(database: DatabaseSync, approvedDigest?: string) {
  const desktop = new PackageStore(database, "test", approvedDigest)
  const remote = new PackageStore(new DatabaseSync(":memory:"), "test", approvedDigest)

  const state = {
    caller,
    channel: { ...channel, approvedDigest },
    confirm: true,
    calls: 0,
    revocations: 0,
    fail: false,
    refused: false,
    lost: false,
    active: new Set<string>(),
    duringConfirm: () => {},
  }

  const manager = createPackageManager({
    store: desktop,
    async preview(bytes) {
      const archive = await inspectArchive(bytes, "preview")

      return { ...archive, files: [] }
    },
    current: () => state.channel,
    caller: () => state.caller,
    revoke: () => {
      state.revocations++
    },
    confirm: async () => {
      state.duringConfirm()

      return state.confirm
    },
    async request(input) {
      const location = input.directory === target.directory ? target : other

      if (input.command) {
        state.calls++

        if (state.refused) throw new PackageRefusal()

        if (state.fail) throw new Error("offline")
        const content = input.source ? Buffer.from(input.source, "base64") : undefined
        const plan = await remote.prepare(location, input.command, content)
        plan.commit()

        if (input.command.action !== "install") {
          state.active.clear()

          if (plan.after?.enabled) state.active.add(plan.after.selected.digest)
        }

        if (state.lost) throw new Error("lost")
      }

      return { instance: channel.instance, location, packages: remote.list(location), active: [...state.active] }
    },
  })

  const run = (input: LocalPackage.Action, directory = target.directory) =>
    manager.run({ directory, ...channel, ...input })

  return { state, desktop, remote, run }
}

test("documents install disabled, stage, switch, restore, survive cold start and only remove the last shared copy", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omnixa-package-"))
  const filename = path.join(root, "packages.sqlite")
  const db = new DatabaseSync(filename)
  const { run, desktop, remote } = pair(db)
  const a = await pack("1")
  const b = await pack("2")

  const change = (action: LocalPackage.Verb, item = a) => ({
    action,
    id: item.id,
    version: item.version,
    digest: item.digest,
  })

  const install = { action: "install" as const, ...a }

  try {
    await run(install)
    await run(install)
    expect(desktop.list(target)).toMatchObject([{ enabled: false, selected: { digest: a.digest } }])
    await run(install, other.directory)
    expect(db.prepare("select count(*) as n from package_blob").get()).toMatchObject({ n: 1 })
    await run(change("enable"))
    await run({ ...b, action: "install" })
    expect(desktop.list(target)).toMatchObject([
      { enabled: true, selected: { digest: a.digest }, candidate: { digest: b.digest } },
    ])
    await run(change("switch", b))
    expect(remote.list(target)).toMatchObject([{ selected: { digest: b.digest }, recovery: { digest: a.digest } }])
    await run(change("restore"))
    await run(change("disable"))
    expect(desktop.export(target, a.digest)).toEqual(Buffer.from(a.source))
    await expect(run({ ...(await pack("1", "changed")), action: "install" })).rejects.toThrow("versionConflict")
    await expect(run({ ...a, source: b.source, action: "install" })).rejects.toThrow("contentChanged")
    expect(remote.list(target)).toEqual(desktop.list(target))
    const cold = new DatabaseSync(filename)
    expect(new PackageStore(cold, "test").list(target)).toMatchObject([
      { enabled: false, selected: { digest: a.digest } },
    ])
    cold.close()
    await run(change("remove"))
    expect(desktop.list(target)).toEqual([])
    expect(desktop.export(other, a.digest)).toEqual(Buffer.from(a.source))
    expect(() => desktop.export(target, a.digest)).toThrow()
    await run(change("remove"), other.directory)
    expect(db.prepare("select count(*) as n from package_blob").get()).toMatchObject({ n: 0 })
  } finally {
    db.close()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined)
  }
})

test("a canceled, stale-window or switched connection confirmation never registers a file", async () => {
  const a = await pack("1")

  for (const issue of ["cancel", "port", "window", "server"]) {
    const db = new DatabaseSync(":memory:")
    const { state, run, desktop } = pair(db)
    const request = run({ action: "install", ...a })

    if (issue === "cancel") state.confirm = false

    if (issue === "port") state.caller = { ...caller, port: 33 }

    if (issue === "window") state.caller = { ...caller, window: 22 }

    if (issue === "server") state.channel = { ...state.channel, instance: randomUUID() }
    await expect(request).rejects.toThrow()
    expect(desktop.list(target)).toEqual([])
    expect(state.calls).toBe(0)
    db.close()
  }
})

test("losing the second receipt keeps an explicit pending operation across reopen, recheck never writes", async () => {
  const db = new DatabaseSync(":memory:")
  const { run, state, desktop, remote } = pair(db)
  const a = await pack("1")
  state.fail = true
  await expect(run({ ...a, action: "install" })).rejects.toThrow("offline")
  expect(new PackageStore(db, "test").pending(target)).toMatchObject([{ action: "install", digest: a.digest }])
  expect(desktop.pending(target)[0].confirmed).toBeGreaterThan(0)
  expect(remote.list(target)).toEqual([])
  state.fail = false
  expect((await run({ action: "list" })).pending).toHaveLength(1)
  expect(state.calls).toBe(1)
  await run({ ...a, action: "install" })
  expect(desktop.pending(target)).toEqual([])
  expect(desktop.list(target)).toEqual(remote.list(target))
  db.close()
})

test("corrupt installed bytes cannot block disable or removal, even after changing hosts", async () => {
  const db = new DatabaseSync(":memory:")
  const { run, desktop } = pair(db)
  const a = await pack("1")
  await run({ ...a, action: "install" })
  const release = desktop.list(target)[0].selected
  await run({ ...release, action: "enable" })
  db.prepare("update package_blob set bytes=?").run(Buffer.from("damaged"))
  expect(() => desktop.export(target, a.digest)).toThrow("contentChanged")
  await run({ ...release, action: "disable" })
  expect(desktop.list(target)[0].enabled).toBe(false)
  await run({ ...release, action: "remove" })
  expect(desktop.list(target)).toEqual([])
  db.close()
})

test("refusal restores the old selection and a lost receipt is reconciled without sending the write twice", async () => {
  const db = new DatabaseSync(":memory:")
  const { run, desktop, remote, state } = pair(db)

  const a = await pack("1"),
    b = await pack("2")

  await run({ ...a, action: "install" })
  await run({ ...b, action: "install" })
  const select = { ...desktop.list(target)[0].candidate!, action: "switch" as const }
  state.refused = true
  await expect(run(select)).rejects.toThrow("refused")
  expect(desktop.list(target)).toEqual(remote.list(target))
  expect(desktop.pending(target)).toEqual([])
  expect(desktop.export(target, a.digest)).toEqual(Buffer.from(a.source))
  state.refused = false
  state.lost = true
  await expect(run(select)).rejects.toThrow("lost")
  expect(desktop.pending(target)).toHaveLength(1)
  const count = state.calls
  state.lost = false
  await run(select)
  expect(state.calls).toBe(count)
  expect(desktop.pending(target)).toEqual([])
  expect(desktop.list(target)).toEqual(remote.list(target))
  db.close()
})

test("reconfirming an interrupted enable after restart checks actual activity, even with identical saved intent", async () => {
  const db = new DatabaseSync(":memory:")
  const { state, run, desktop } = pair(db)
  const a = await pack("1")
  await run({ ...a, action: "install" })
  const enable = { ...desktop.list(target)[0].selected, action: "enable" as const }
  await run(enable)
  state.active.clear()
  state.fail = true
  await expect(run(enable)).rejects.toThrow("offline")
  state.fail = false
  const before = state.calls
  const inventory = await run({ action: "list" })
  expect(inventory.active).toEqual([])
  expect(inventory.pending).toHaveLength(1)
  expect(state.calls).toBe(before)
  expect((await run(enable)).active).toEqual([a.digest])
  expect(state.calls).toBe(before + 1)
  expect(desktop.pending(target)).toEqual([])
  db.close()
})

test("replacing the originating IPC port during the native dialog cancels without either write", async () => {
  const db = new DatabaseSync(":memory:")
  const { state, run, desktop } = pair(db)
  state.duringConfirm = () => {
    state.caller = { ...caller, port: 99 }
  }

  await expect(run({ ...(await pack("1")), action: "install" })).rejects.toThrow("connectionChanged")
  expect(desktop.list(target)).toEqual([])
  expect(desktop.pending(target)).toEqual([])
  expect(state.calls).toBe(0)
  db.close()
})

test("concurrent submissions for the same package cannot both write", async () => {
  const db = new DatabaseSync(":memory:")
  const { state, run, desktop, remote } = pair(db)
  const a = await pack("1")
  const attempt = () => run({ ...a, action: "install" })
  const results = await Promise.allSettled([attempt(), attempt()])
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
  expect(state.calls).toBe(1)
  expect(desktop.pending(target)).toEqual([])
  expect(desktop.list(target)).toEqual(remote.list(target))
  db.close()
})

async function composer() {
  const agent = "---\nkind: agent\nname: reader\ndescription: Read\n---\nRead the notes."

  const profile = `kind: custom-profile
name: Notes
description: Read
root:
  kind: agent
  source: asset
  id: reader
  relativePath: reader.md
  revision: ${createHash("sha256").update(agent).digest("hex")}
agents: []
bindings: {}
presentation: native
requestedCapabilities: []`

  const manifest = {
    schema: "omnixa.local-package/1",
    id: "notes.review",
    name: "Review",
    version: "1",
    hostVersion: "test",
    capabilities: [
      "asset.agent",
      "asset.profile",
      "tool.read:notes/*",
      "window.session.composer.actions",
      "window.session.compose",
    ],
    assets: [
      { kind: "agent", path: "agents/reader.md" },
      { kind: "profile", path: "custom-profiles/team/check.yaml" },
    ],
    renderer: "review.cjs",
    imports: {
      renderer: [
        "@omnixa/gui-extensions/sdk",
        "@omnixa/ui/button",
        "@omnixa/ui/toast",
        "@omnixa/util/error",
        "solid-js",
        "solid-js/web",
      ],
    },
  }

  const writer = new ZipWriter(new Uint8ArrayWriter())
  const code = 'throw new Error("The desktop manager must not execute this")'
  await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
  await writer.add(manifest.renderer, new TextReader(code))
  await writer.add(manifest.assets[0].path, new TextReader(agent))
  await writer.add(manifest.assets[1].path, new TextReader(profile))
  const source = await writer.close()
  const item = { id: manifest.id, version: manifest.version, digest: createHash("sha256").update(source).digest("hex") }

  return { code, source, item }
}

test("the executable receipt is exclusive to confirmed enable, never a list, cancellation, install or removal", async () => {
  const { code, item, source } = await composer()
  const install = { ...item, source, action: "install" as const }
  const db = new DatabaseSync(":memory:")
  const ordinary = pair(db)
  await expect(ordinary.run(install)).rejects.toThrow("conflict")
  expect(ordinary.state.calls).toBe(0)
  const { run, state } = pair(db, item.digest)
  expect((await run(install)).entry).toBeUndefined()
  state.confirm = false
  const enable = { ...item, action: "enable" as const }
  await expect(run(enable)).rejects.toThrow("canceled")
  expect(state.calls).toBe(1)
  state.confirm = true
  const enabled = await run(enable)
  expect(enabled.entry).toEqual({
    ...item,
    location: target,
    profile: "team/check.yaml",
    source: code,
    operation: enabled.pending[0]?.operation,
    attempt: enabled.entry?.attempt,
    capabilities: [
      "asset.agent",
      "asset.profile",
      "tool.read:notes/*",
      "window.session.composer.actions",
      "window.session.compose",
    ],
    imports: [
      "@omnixa/gui-extensions/sdk",
      "@omnixa/ui/button",
      "@omnixa/ui/toast",
      "@omnixa/util/error",
      "solid-js",
      "solid-js/web",
    ],
  })
  expect(enabled.pending).toMatchObject([{ action: "enable", id: item.id, digest: item.digest, phase: "window" }])
  expect((await run({ action: "list" })).entry).toBeUndefined()
  expect((await run({ action: "list" }, other.directory)).entry).toBeUndefined()
  expect((await run({ ...item, action: "disable" })).entry).toBeUndefined()
  expect((await run({ ...item, action: "remove" })).entry).toBeUndefined()
  db.close()
})

test("a lost executable confirmation cannot be completed after its approval is withdrawn", async () => {
  const { item, source } = await composer()
  const db = new DatabaseSync(":memory:")
  const { run, state, desktop } = pair(db, item.digest)
  await run({ ...item, source, action: "install" })
  const enable = { ...item, action: "enable" as const }
  state.lost = true
  await expect(run(enable)).rejects.toThrow("lost")
  state.channel = { ...channel, approvedDigest: undefined }
  state.lost = false
  await expect(run(enable)).rejects.toThrow("notAuthorized")
  expect(desktop.pending(target)).toHaveLength(1)
  expect(state.calls).toBe(2)
  db.close()
})

for (const action of ["enable", "install"] as const) {
  for (const failure of ["fail", "lost"] as const) {
    test(`native withdrawal of a pending ${action} after ${failure} does not replay revoked code`, async () => {
      const { item, source } = await composer()
      const db = new DatabaseSync(":memory:")
      const { run, state, desktop, remote } = pair(db, item.digest)
      const install = { ...item, source, action: "install" as const }

      if (action === "enable") await run(install)
      state[failure] = true
      await expect(run(action === "enable" ? { ...item, action } : install)).rejects.toThrow()
      state[failure] = false
      state.channel = { ...channel, approvedDigest: undefined }
      const withdraw = () => run({ ...item, action: action === "enable" ? "disable" : "remove" })
      state.confirm = false
      await expect(withdraw()).rejects.toThrow("canceled")
      expect(desktop.pending(target)).toHaveLength(1)
      state.confirm = true
      const writes = state.calls
      const result = await withdraw()
      expect(state.calls).toBe(writes + (failure === "lost" ? 1 : 0))
      expect(result.pending).toEqual([])
      expect(result.active).toEqual([])
      expect(result.entry).toBeUndefined()
      expect(result.desktop).toEqual(remote.list(target))
      expect(result.desktop.map((row) => row.enabled)).toEqual(action === "enable" ? [false] : [])
      db.close()
    })
  }
}

test("withdrawing an incomplete document install never revokes an unrelated composer", async () => {
  const db = new DatabaseSync(":memory:")
  const { run, state } = pair(db)
  const item = await pack("1")
  state.fail = true
  await expect(run({ ...item, action: "install" })).rejects.toThrow("offline")
  state.fail = false
  await run({ action: "remove", id: item.id, version: item.version, digest: item.digest })
  expect(state.revocations).toBe(0)
  db.close()
})

test("switch and restore on an enabled package keep pending when backend is not active and return window entry when active", async () => {
  const db = new DatabaseSync(":memory:")
  const desktop = new PackageStore(db, "test")
  const remote = new PackageStore(new DatabaseSync(":memory:"), "test")
  let backendActivates = true
  const revoked: Array<{ instance: string; directory: string; packageID?: string }> = []
  const active = new Set<string>()

  const manager = createPackageManager({
    store: desktop,
    async preview(bytes) {
      const archive = await inspectArchive(bytes, "preview")

      return { ...archive, files: [] }
    },
    current: () => channel,
    caller: () => caller,
    revoke: (instance, directory, packageID) => {
      revoked.push({ instance, directory, packageID })
    },
    confirm: async () => true,
    async request(input) {
      if (input.command) {
        const content = input.source ? Buffer.from(input.source, "base64") : undefined
        const plan = await remote.prepare(target, input.command, content)
        plan.commit()

        if (input.command.action !== "install") {
          active.clear()

          if (plan.after?.enabled && backendActivates) active.add(plan.after.selected.digest)
        }
      }

      return { instance: channel.instance, location: target, packages: remote.list(target), active: [...active] }
    },
  })

  const run = (input: LocalPackage.Action) => manager.run({ directory: target.directory, ...channel, ...input })
  const a = await pack("1")
  const b = await pack("2")

  const op = (action: LocalPackage.Verb, item: typeof a) => ({
    action,
    id: item.id,
    version: item.version,
    digest: item.digest,
  })

  await run({ ...a, action: "install" })
  await run(op("enable", a))
  await run({ ...b, action: "install" })

  // Switch while enabled, but backend fails to activate B -> must reject and preserve pending!
  backendActivates = false
  await expect(run(op("switch", b))).rejects.toThrow("incomplete")
  expect(desktop.pending(target)).toMatchObject([{ action: "switch", id: b.id, digest: b.digest }])

  // Now backend becomes healthy -> retrying switch completes pending cleanly.
  backendActivates = true
  const switched = await run(op("switch", b))
  expect(switched.pending).toEqual([])
  expect(switched.active).toEqual([b.digest])

  // Restore while enabled, but backend fails to activate A -> must reject and preserve pending!
  backendActivates = false
  await expect(run(op("restore", a))).rejects.toThrow("incomplete")
  expect(desktop.pending(target)).toMatchObject([{ action: "restore", id: a.id, digest: a.digest }])

  // Backend healthy -> retrying restore completes pending.
  backendActivates = true
  const restored = await run(op("restore", a))
  expect(restored.pending).toEqual([])
  expect(restored.active).toEqual([a.digest])
  db.close()
})

test("two-phase window confirmation keeps pending on receiver failure, survives cold start, rejects late acks, and supports restore/disable", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omnixa-pkg-2phase-"))
  const dbPath = path.join(root, "desktop.sqlite")

  const makeWinPkg = async (version: string) => {
    const manifest = {
      schema: "omnixa.local-package/1",
      id: "demo.pkg",
      name: "Demo",
      version,
      hostVersion: "test",
      capabilities: ["window.settings", "server.rpc"],
      assets: [],
      renderer: "panel.cjs",
      imports: { renderer: ["@omnixa/gui-extensions/sdk"] },
      server: { id: "demo.srv", entry: "server.js", imports: ["@omnixa/plugin"] },
      management: { page: "demo.page", rpc: "demo.rpc" },
    }

    const writer = new ZipWriter(new Uint8ArrayWriter())
    await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
    await writer.add("panel.cjs", new TextReader(`module.exports = { default() {} }`))
    await writer.add("server.js", new TextReader(`export default {}`))
    const source = await writer.close()

    return { id: manifest.id, version, digest: createHash("sha256").update(source).digest("hex"), source }
  }

  const a = await makeWinPkg("1.0.0")
  const b = await makeWinPkg("2.0.0")
  const c = await makeWinPkg("3.0.0")
  const allowed = [a.digest, b.digest, c.digest]
  const db = new DatabaseSync(dbPath)
  const remoteDb = new DatabaseSync(":memory:")

  try {
    let currentAllowed: readonly string[] | undefined = allowed
    let currentCaller = caller
    let serverCalls = 0
    let gen = 0
    let serverState: LocalPackage.ServerPackageState[] = []
    let failServer = false
    const revokes: Array<{ packageID?: string; digest?: string }> = []
    const remote = new PackageStore(remoteDb, "test", allowed)

    const createMgr = (storeDb: DatabaseSync) => {
      const store = new PackageStore(storeDb, "test", allowed)

      return {
        store,
        mgr: createPackageManager({
          store,
          preview: async (bytes) => ({
            ...(await inspectArchive(bytes, "preview", undefined, currentAllowed)),
            files: [],
          }),
          current: () => ({ ...channel, approvedDigests: currentAllowed }),
          caller: () => currentCaller,
          confirm: async () => true,
          revoke: (_inst, _dir, packageID, digest) => {
            revokes.push({ packageID, digest })
          },
          request: async (input) => {
            if (input.command) {
              serverCalls++

              if (failServer) throw new Error("server_offline")
              const content = input.source ? Buffer.from(input.source, "base64") : undefined
              const plan = await remote.prepare(target, input.command, content)
              plan.commit()

              if (input.command.action !== "install") {
                serverState = plan.after?.enabled
                  ? [
                      {
                        id: a.id,
                        serverID: "demo.srv",
                        status: "active",
                        digest: plan.after.selected.digest,
                        activationGeneration: `gen${++gen}`,
                      },
                    ]
                  : []
              }
            }

            return {
              instance: channel.instance,
              location: target,
              packages: remote.list(target),
              active: serverState.map((item) => item.digest),
              serverPackages: serverState,
            }
          },
        }),
      }
    }

    const first = createMgr(db)
    const run1 = (op: LocalPackage.Action) => first.mgr.run({ directory: target.directory, ...channel, ...op })

    await run1({ action: "install", ...a })
    const enableA = await run1({ action: "enable", id: a.id, version: a.version, digest: a.digest })
    expect(enableA.pending).toMatchObject([{ action: "enable", digest: a.digest, phase: "window" }])
    expect(enableA.entry?.operation).toBe(enableA.pending[0].operation)

    // Confirm window mount for A -> clears pending.
    const ackA = await first.mgr.confirmWindow({
      ...channel,
      directory: target.directory,
      location: target,
      id: a.id,
      version: a.version,
      digest: a.digest,
      operation: enableA.entry!.operation!,
      attempt: enableA.entry!.attempt!,
      ok: true,
    })

    expect(ackA).toEqual({ ok: true, pending: [] })

    // Stage B and switch A -> B.
    await run1({ action: "install", ...b })
    revokes.length = 0
    const switchB = await run1({ action: "switch", id: b.id, version: b.version, digest: b.digest })
    // Outgoing revoke is scoped to A's digest so B's mount is not cancelled.
    expect(revokes).toEqual([{ packageID: a.id, digest: a.digest }])
    expect(switchB.pending).toMatchObject([{ action: "switch", digest: b.digest, phase: "window" }])

    // Window mount fails -> pending stays with recorded error reason.
    const failAck = await first.mgr.confirmWindow({
      ...channel,
      directory: target.directory,
      location: target,
      id: b.id,
      version: b.version,
      digest: b.digest,
      operation: switchB.entry!.operation!,
      attempt: switchB.entry!.attempt!,
      ok: false,
      error: "renderer_threw",
    })

    expect(failAck.ok).toBe(false)
    expect(failAck.pending).toMatchObject([
      { action: "switch", digest: b.digest, phase: "window", error: "renderer_threw" },
    ])

    // Cold restart (new DB handle + new caller port): pending persists with error.
    db.close()
    const coldDb = new DatabaseSync(dbPath)

    try {
      currentCaller = { window: 2, port: 19 }
      const second = createMgr(coldDb)
      const run2 = (op: LocalPackage.Action) => second.mgr.run({ directory: target.directory, ...channel, ...op })

      // Late ack from old caller/port is rejected.
      const lateAck = await second.mgr.confirmWindow({
        ...channel,
        directory: target.directory,
        location: target,
        id: b.id,
        version: b.version,
        digest: b.digest,
        operation: switchB.entry!.operation!,
        attempt: switchB.entry!.attempt!,
        ok: true,
      })

      expect(lateAck.ok).toBe(false)
      expect(lateAck.pending).toHaveLength(1)

      // Retry switch B after cold start skips duplicate backend write and re-issues window entry.
      const callsBeforeRetry = serverCalls
      const retryB = await run2({ action: "switch", id: b.id, version: b.version, digest: b.digest })
      expect(serverCalls).toBe(callsBeforeRetry)
      expect(retryB.entry?.digest).toBe(b.digest)
      expect(retryB.pending).toMatchObject([{ action: "switch", digest: b.digest, phase: "window" }])

      // Instead of confirming B, revoke A's approval -> restore A must fail notAuthorized, while disable still works.
      currentAllowed = [b.digest]
      await expect(run2({ action: "restore", id: a.id, version: a.version, digest: a.digest })).rejects.toThrow(
        "notAuthorized",
      )
      // Re-allow A and restore A from pending switch B.
      currentAllowed = allowed
      const restoredA = await run2({ action: "restore", id: a.id, version: a.version, digest: a.digest })
      expect(restoredA.entry?.digest).toBe(a.digest)
      expect(
        await second.mgr.confirmWindow({
          ...channel,
          directory: target.directory,
          location: target,
          id: a.id,
          version: a.version,
          digest: a.digest,
          operation: restoredA.entry!.operation!,
          attempt: restoredA.entry!.attempt!,
          ok: true,
        }),
      ).toEqual({ ok: true, pending: [] })

      // Stage C and simulate backend failure during switch A -> C (server still has A enabled), then user disables package.
      await run2({ action: "install", ...c })
      failServer = true
      await expect(run2({ action: "switch", id: c.id, version: c.version, digest: c.digest })).rejects.toThrow(
        "server_offline",
      )
      expect(second.store.pending(target)).toMatchObject([{ action: "switch", digest: c.digest, phase: "backend" }])
      failServer = false
      const disabled = await run2({ action: "disable", id: c.id, version: c.version, digest: c.digest })
      expect(disabled.pending).toEqual([])
      expect(disabled.desktop[0].enabled).toBe(false)
      expect(disabled.packages[0].enabled).toBe(false)
    } finally {
      coldDb.close()
    }
  } finally {
    remoteDb.close()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined)
  }
})

async function packDual(version: string, tag: string) {
  const manifest = {
    schema: "omnixa.local-package/1",
    id: "demo.pkg",
    name: "Demo",
    version,
    hostVersion: "test",
    assets: [],
    capabilities: ["window.settings", "server.rpc"],
    renderer: "panel.cjs",
    imports: { renderer: ["@omnixa/gui-extensions/sdk"] },
    server: { id: "demo.server", entry: "server.js", imports: ["@omnixa/plugin"] },
    management: { page: "demo.page", rpc: "demo.rpc" },
  }

  const writer = new ZipWriter(new Uint8ArrayWriter())
  await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
  await writer.add("panel.cjs", new TextReader(`module.exports = { default() { return "${tag}" } }`))
  await writer.add("server.js", new TextReader(`export default {}`))
  const source = await writer.close()

  return { id: manifest.id, version, digest: createHash("sha256").update(source).digest("hex"), source }
}

test("P1-A: second window attaches to healthy project without reselecting backend; closing W2 preserves W1; dead backend recovers", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omnixa-p1a-"))
  const localDb = new DatabaseSync(":memory:")
  const remoteDb = new DatabaseSync(":memory:")

  try {
    const pkg = await packDual("1.0.0", "window-pair")
    const local = new PackageStore(localDb, "test", [pkg.digest])
    const remote = new PackageStore(remoteDb, "test", [pkg.digest])
    const channel = { server: "http://127.0.0.1:4096", instance: "inst-pair", approvedDigests: [pkg.digest] }
    const writeActions: string[] = []
    let backendActive = false
    let activationCount = 0
    let generation: string | undefined

    const request = async (input: LocalPackage.Request): Promise<LocalPackage.Inventory> => {
      if (input.command) {
        writeActions.push(input.command.action)

        const plan = await remote.prepare(
          target,
          input.command,
          input.source ? Buffer.from(input.source, "base64") : undefined,
        )

        plan.commit()

        if (input.command.action === "enable") {
          backendActive = true
          activationCount += 1
          generation = `act-${activationCount}`
        }

        if (input.command.action === "disable" || input.command.action === "remove") {
          backendActive = false
          generation = undefined
        }
      }

      return {
        instance: channel.instance,
        location: target,
        packages: remote.list(target),
        active: backendActive ? [pkg.digest] : [],
        serverPackages: backendActive
          ? [
              {
                id: pkg.id,
                serverID: "demo.server",
                digest: pkg.digest,
                status: "active",
                activationGeneration: generation,
              },
            ]
          : [],
      }
    }

    const makeWindow = (winNum: number) => {
      const mgr = createPackageManager({
        store: local,
        preview: async (bytes) => ({ ...(await inspectArchive(bytes, "preview", undefined, [pkg.digest])), files: [] }),
        current: () => channel,
        caller: () => ({ window: winNum, port: winNum + 10 }),
        confirm: async () => true,
        request,
      })

      const run = (action: LocalPackage.Action) => mgr.run({ directory: target.directory, ...channel, ...action })

      return { mgr, run }
    }

    const w1 = makeWindow(1)
    const w2 = makeWindow(2)

    await w1.run({ action: "install", ...pkg })
    const w1Enable = await w1.run({ action: "enable", id: pkg.id, version: pkg.version, digest: pkg.digest })
    expect(w1Enable.entry?.activationGeneration).toBe("act-1")

    const w1Ack = await w1.mgr.confirmWindow({
      ...channel,
      directory: target.directory,
      location: target,
      id: pkg.id,
      version: pkg.version,
      digest: pkg.digest,
      operation: w1Enable.entry!.operation!,
      attempt: w1Enable.entry!.attempt!,
      ok: true,
    })

    expect(w1Ack).toEqual({ ok: true, pending: [] })
    expect(activationCount).toBe(1)
    writeActions.length = 0

    // W2 list performs zero writes; W2 explicit enable attaches window without server write or backend reselection.
    const w2List = await w2.run({ action: "list" })
    expect(w2List.serverPackages?.[0]?.activationGeneration).toBe("act-1")
    expect(writeActions).toEqual([])
    const w2Enable = await w2.run({ action: "enable", id: pkg.id, version: pkg.version, digest: pkg.digest })
    expect(writeActions).toEqual([])
    expect(activationCount).toBe(1)
    expect(w2Enable.pending).toEqual([])
    expect(w2Enable.entry?.activationGeneration).toBe("act-1")

    const w2Ack = await w2.mgr.confirmWindow({
      ...channel,
      directory: target.directory,
      location: target,
      id: pkg.id,
      version: pkg.version,
      digest: pkg.digest,
      operation: w2Enable.entry!.operation!,
      attempt: w2Enable.entry!.attempt!,
      ok: true,
    })

    expect(w2Ack).toEqual({ ok: true, pending: [] })
    expect(activationCount).toBe(1)

    // W1 still sees the exact same generation and 0 pending.
    const w1After = await w1.run({ action: "list" })
    expect(w1After.serverPackages?.[0]?.activationGeneration).toBe("act-1")
    expect(w1After.pending).toEqual([])

    // If backend actually dies, explicit enable DOES write to server and recovers backend!
    backendActive = false
    generation = undefined
    const recovered = await w1.run({ action: "enable", id: pkg.id, version: pkg.version, digest: pkg.digest })
    expect(writeActions).toEqual(["enable"])
    expect(activationCount).toBe(2)
    expect(recovered.entry?.activationGeneration).toBe("act-2")
  } finally {
    localDb.close()
    remoteDb.close()
    await rm(root, { recursive: true, force: true })
  }
})

test("P1-B: stale attempt ack, stale failure, and backend generation change before confirm cannot clear pending or clobber new mount", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omnixa-p1b-"))
  const localDb = new DatabaseSync(":memory:")
  const remoteDb = new DatabaseSync(":memory:")

  try {
    const pkg = await packDual("1.0.0", "stale-ack")
    const local = new PackageStore(localDb, "test", [pkg.digest])
    const remote = new PackageStore(remoteDb, "test", [pkg.digest])
    const channel = { server: "http://127.0.0.1:4096", instance: "inst-p1b", approvedDigests: [pkg.digest] }
    let generation = "act-gen-1"
    let active = false

    const request = async (input: LocalPackage.Request): Promise<LocalPackage.Inventory> => {
      if (input.command) {
        const plan = await remote.prepare(
          target,
          input.command,
          input.source ? Buffer.from(input.source, "base64") : undefined,
        )

        plan.commit()

        if (input.command.action === "enable") active = true
      }

      return {
        instance: channel.instance,
        location: target,
        packages: remote.list(target),
        active: active ? [pkg.digest] : [],
        serverPackages: active
          ? [
              {
                id: pkg.id,
                serverID: "demo.server",
                digest: pkg.digest,
                status: "active",
                activationGeneration: generation,
              },
            ]
          : [],
      }
    }

    const mgr = createPackageManager({
      store: local,
      preview: async (bytes) => ({ ...(await inspectArchive(bytes, "preview", undefined, [pkg.digest])), files: [] }),
      current: () => channel,
      caller: () => ({ window: 1, port: 11 }),
      confirm: async () => true,
      request,
    })

    const run = (action: LocalPackage.Action) => mgr.run({ directory: target.directory, ...channel, ...action })

    await run({ action: "install", ...pkg })
    const attempt1 = await run({ action: "enable", id: pkg.id, version: pkg.version, digest: pkg.digest })
    // Second mount attempt under the same durable operation supersedes attempt1!
    const attempt2 = await run({ action: "enable", id: pkg.id, version: pkg.version, digest: pkg.digest })
    expect(attempt1.entry?.operation).toBe(attempt2.entry?.operation)
    expect(attempt1.entry?.attempt).not.toBe(attempt2.entry?.attempt)

    // Stale success from attempt1 must be rejected and leave pending intact.
    const staleOk = await mgr.confirmWindow({
      ...channel,
      directory: target.directory,
      location: target,
      id: pkg.id,
      version: pkg.version,
      digest: pkg.digest,
      operation: attempt1.entry!.operation!,
      attempt: attempt1.entry!.attempt!,
      ok: true,
    })

    expect(staleOk.ok).toBe(false)
    expect(staleOk.pending).toHaveLength(1)

    // Stale failure from attempt1 must NOT write an error or invalidate attempt2!
    const staleFail = await mgr.confirmWindow({
      ...channel,
      directory: target.directory,
      location: target,
      id: pkg.id,
      version: pkg.version,
      digest: pkg.digest,
      operation: attempt1.entry!.operation!,
      attempt: attempt1.entry!.attempt!,
      ok: false,
      error: "old_attempt_error",
    })

    expect(staleFail.ok).toBe(false)
    expect(staleFail.pending[0]?.error).toBeUndefined()

    // Backend changes generation BEFORE attempt2 confirms -> rejected with activation_changed, pending preserved!
    generation = "act-gen-2"

    const changedAck = await mgr.confirmWindow({
      ...channel,
      directory: target.directory,
      location: target,
      id: pkg.id,
      version: pkg.version,
      digest: pkg.digest,
      operation: attempt2.entry!.operation!,
      attempt: attempt2.entry!.attempt!,
      ok: true,
    })

    expect(changedAck.ok).toBe(false)
    expect(changedAck.pending).toMatchObject([{ phase: "window", error: "activation_changed" }])

    // Fresh attempt observes act-gen-2 and completes cleanly!
    const attempt3 = await run({ action: "enable", id: pkg.id, version: pkg.version, digest: pkg.digest })
    expect(attempt3.entry?.activationGeneration).toBe("act-gen-2")

    const freshAck = await mgr.confirmWindow({
      ...channel,
      directory: target.directory,
      location: target,
      id: pkg.id,
      version: pkg.version,
      digest: pkg.digest,
      operation: attempt3.entry!.operation!,
      attempt: attempt3.entry!.attempt!,
      ok: true,
    })

    expect(freshAck).toEqual({ ok: true, pending: [] })
  } finally {
    localDb.close()
    remoteDb.close()
    await rm(root, { recursive: true, force: true })
  }
})

test("P2-E: window-only command package activates and confirms without waiting for server-side active entry", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omnixa-p2e-"))
  const localDb = new DatabaseSync(":memory:")
  const remoteDb = new DatabaseSync(":memory:")

  try {
    const manifest = {
      schema: "omnixa.local-package/1",
      id: "demo.cmd",
      name: "Window Command",
      version: "1.0.0",
      hostVersion: "test",
      assets: [],
      capabilities: ["window.command"],
      renderer: "renderer.cjs",
      imports: { renderer: ["@omnixa/gui-extensions/sdk"] },
    }

    const writer = new ZipWriter(new Uint8ArrayWriter())
    await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
    await writer.add("renderer.cjs", new TextReader("exports.default = function () {}\n"))
    const bytes = await writer.close()
    const digest = createHash("sha256").update(bytes).digest("hex")
    const local = new PackageStore(localDb, "test", [digest])
    const remote = new PackageStore(remoteDb, "test", [digest])
    const channel = { server: "http://127.0.0.1:4096", instance: "inst-p2e", approvedDigests: [digest] }

    const request = async (input: LocalPackage.Request): Promise<LocalPackage.Inventory> => {
      if (input.command) {
        const plan = await remote.prepare(
          target,
          input.command,
          input.source ? Buffer.from(input.source, "base64") : undefined,
        )

        plan.commit()
      }

      // Server inventory naturally has active: [] for a window-only package with no assets/server!
      return { instance: channel.instance, location: target, packages: remote.list(target), active: [] }
    }

    const mgr = createPackageManager({
      store: local,
      preview: async (raw) => ({ ...(await inspectArchive(raw, "preview", undefined, [digest])), files: [] }),
      current: () => channel,
      caller: () => ({ window: 1, port: 11 }),
      confirm: async () => true,
      request,
    })

    const run = (action: LocalPackage.Action) => mgr.run({ directory: target.directory, ...channel, ...action })

    await run({ action: "install", id: manifest.id, version: manifest.version, digest, source: bytes })
    const enabled = await run({ action: "enable", id: manifest.id, version: manifest.version, digest })
    expect(enabled.entry?.id).toBe(manifest.id)
    expect(enabled.pending).toMatchObject([{ phase: "window", id: manifest.id }])

    const ack = await mgr.confirmWindow({
      ...channel,
      directory: target.directory,
      location: target,
      id: manifest.id,
      version: manifest.version,
      digest,
      operation: enabled.entry!.operation!,
      attempt: enabled.entry!.attempt!,
      ok: true,
    })

    expect(ack).toEqual({ ok: true, pending: [] })
  } finally {
    localDb.close()
    remoteDb.close()
    await rm(root, { recursive: true, force: true })
  }
})

test("shared attempts store preserves window confirmation across separate IPC manager instances", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omnixa-shared-attempts-"))
  const localDb = new DatabaseSync(":memory:")
  const remoteDb = new DatabaseSync(":memory:")

  try {
    const pkg = await packDual("1.0.0", "shared-attempts")
    const local = new PackageStore(localDb, "test", [pkg.digest])
    const remote = new PackageStore(remoteDb, "test", [pkg.digest])
    const channel = { server: "http://127.0.0.1:4096", instance: "inst-shared", approvedDigests: [pkg.digest] }
    const sharedAttempts = new Map()

    const request = async (input: LocalPackage.Request): Promise<LocalPackage.Inventory> => {
      if (input.command) {
        const plan = await remote.prepare(
          target,
          input.command,
          input.source ? Buffer.from(input.source, "base64") : undefined,
        )

        plan.commit()
      }

      const list = remote.list(target)
      const isEnabled = list.some((row) => row.selected.digest === pkg.digest && row.enabled)

      return {
        instance: channel.instance,
        location: target,
        packages: list,
        active: isEnabled ? [pkg.digest] : [],
        serverPackages: isEnabled
          ? [
              {
                id: pkg.id,
                serverID: "demo.server",
                digest: pkg.digest,
                status: "active",
                activationGeneration: "gen-1",
              },
            ]
          : [],
      }
    }

    const makeManager = () =>
      createPackageManager({
        store: local,
        attempts: sharedAttempts,
        preview: async (raw) => ({ ...(await inspectArchive(raw, "preview", undefined, [pkg.digest])), files: [] }),
        current: () => channel,
        caller: () => ({ window: 1, port: 11 }),
        confirm: async () => true,
        request,
      })

    // IPC call #1: install
    await makeManager().run({ directory: target.directory, ...channel, action: "install", ...pkg })

    // IPC call #2: enable (new manager instance sharing attempts map)
    const enabled = await makeManager().run({
      directory: target.directory,
      ...channel,
      action: "enable",
      id: pkg.id,
      version: pkg.version,
      digest: pkg.digest,
    })

    expect(enabled.entry?.attempt).toBeTruthy()

    // IPC call #3: confirmWindow (another new manager instance sharing attempts map)
    const ack = await makeManager().confirmWindow({
      ...channel,
      directory: target.directory,
      location: target,
      id: pkg.id,
      version: pkg.version,
      digest: pkg.digest,
      operation: enabled.entry!.operation!,
      attempt: enabled.entry!.attempt!,
      ok: true,
    })

    expect(ack).toEqual({ ok: true, pending: [] })
  } finally {
    localDb.close()
    remoteDb.close()
    await rm(root, { recursive: true, force: true })
  }
})

async function ordinaryPair(storage?: Parameters<typeof createPackageManager>[0]["storage"]) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omnixa-ordinary-package-")))
  const directory = path.join(root, "project")
  await mkdir(directory)
  const location = decode({ directory, project: { id: "ordinary", directory, canonical: directory } })
  const desktop = PackageDatabase.open({ data: path.join(root, "desktop"), channel: "desktop-test", version: "test" })
  const server = PackageDatabase.open({ data: path.join(root, "server"), channel: "test", version: "test" })
  const connection = { ...channel, lifecycle: true }

  for (const database of [desktop, server])
    database.confirmTarget({
      target: location,
      identities: database.targetIdentities(location),
      operation: randomUUID(),
      confirmed: Date.now(),
      instance: connection.instance,
      assertCurrent: () => {},
    })

  const capabilities: readonly string[] = []

  const state = {
    authority: {},
    caller: { ...caller },
    confirm: true,
    calls: 0,
    confirmations: 0,
    duringConfirm: () => {},
    capabilities,
    active: new Array<string>(),
    refused: false,
    lost: false,
  }

  const managerOptions: Parameters<typeof createPackageManager>[0] = {
    store: desktop.store,
    database: desktop,
    authority: () => state.authority,
    current: () => connection,
    caller: () => state.caller,
    preview: async (bytes) => ({ ...(await inspectArchive(bytes, "preview")), files: [] }),
    confirm: async () => {
      state.confirmations++
      state.duringConfirm()

      return state.confirm
    },
    async request(input, capabilities) {
      if (input.command) {
        state.calls++

        if (state.refused) throw new PackageRefusal()
        state.capabilities = capabilities ?? []

        const prepareBase = {
          instance: connection.instance,
          assertCurrent: () => {},
          command: input.command,
        }

        const source = input.source ? Buffer.from(input.source, "base64") : undefined

        const plan =
          input.command.action === "install"
            ? await server.prepare(
                { ...prepareBase, approval: { capabilities: capabilities ?? [], source: "native" } },
                source,
              )
            : await server.prepare(prepareBase, source)

        plan.commit()
        state.active = plan.after?.enabled ? [plan.after.selected.digest] : []

        if (state.lost) throw new Error("lost")
      }

      const packages = server.store.list(location)

      return {
        instance: connection.instance,
        location,
        packages,
        active: state.active,
        serverPackages: packages
          .filter((row) => row.enabled)
          .map((row) => ({
            id: row.selected.id,
            serverID: "demo.server",
            digest: row.selected.digest,
            status: "active" as const,
            activationGeneration: "ordinary-generation",
          })),
      }
    },
  }

  if (storage) managerOptions.storage = storage
  const manager = createPackageManager(managerOptions)

  return {
    state,
    manager,
    desktop,
    server,
    location,
    run: (input: LocalPackage.Action) => manager.run({ ...connection, directory, ...input }),
    async close() {
      desktop.close()
      server.close()
      await rm(root, { recursive: true, force: true })
    },
  }
}

// Only the ordinary pair opens private on-disk channel databases on both sides.
const it = test.skipIf(process.platform === "win32")

it("without native storage controls an ordinary package manager cannot clear data or issue a package write", async () => {
  const pair = await ordinaryPair()

  try {
    const input = { ...channel, directory: pair.location.directory }
    const subject = { kind: "purge" as const, id: "retained", digest: "a".repeat(64) }
    await expect(pair.manager.storageList(input)).rejects.toThrow("unavailable")
    await expect(pair.manager.changeStorage({ ...input, subject })).rejects.toThrow("unavailable")
    expect(pair.state.confirmations).toBe(0)
    expect(pair.state.calls).toBe(0)
  } finally {
    await pair.close()
  }
})

it("only a live confirming window can commit its private preview of retained storage", async () => {
  const subject = { kind: "purge" as const, id: "retained", digest: "a".repeat(64) }
  const ticket = randomUUID()
  const calls: LifecycleCommand[] = []
  const state = { accept: false, during: () => {}, prompts: 0 }

  const pair = await ordinaryPair({
    async control(command) {
      calls.push(command)

      if (command.action === "storagePreview")
        return {
          action: command.action,
          ticket,
          preview: {
            id: command.subject.id,
            digest: command.subject.digest,
            target: command.target,
            version: "1",
            serverID: "retained.server",
            keyCount: 2,
            totalBytes: 30,
            snapshotDigest: "c".repeat(64),
          },
        }

      if (command.action === "storageCommit")
        return { action: command.action, operation: command.operation, outcome: "committed" }
      throw new Error("unexpected action")
    },
    async confirm(preview) {
      expect(preview).toMatchObject({ id: subject.id, digest: subject.digest, keyCount: 2, totalBytes: 30 })
      state.prompts++
      state.during()

      return state.accept
    },
  })

  const input = { ...channel, directory: pair.location.directory, subject }

  try {
    expect(await pair.manager.changeStorage(input)).toBe("canceled")
    state.accept = true
    state.during = () => {
      pair.state.caller = { ...pair.state.caller, port: pair.state.caller.port + 1 }
    }

    await expect(pair.manager.changeStorage(input)).rejects.toThrow("connectionChanged")
    state.during = () => {
      pair.state.authority = {}
    }

    await expect(pair.manager.changeStorage(input)).rejects.toThrow("connectionChanged")
    expect(calls.map((row) => row.action)).toEqual(["storagePreview", "storagePreview", "storagePreview"])
    state.during = () => {}

    expect(await pair.manager.changeStorage(input)).toBe("committed")
    expect(state.prompts).toBe(4)
    expect(calls.at(-1)).toMatchObject({ action: "storageCommit", ticket, ...pair.state.caller })
    expect(pair.state.calls).toBe(0)
  } finally {
    await pair.close()
  }
})

it("ordinary first install approves the native capability snapshot without admitting executable activation or a legacy renderer", async () => {
  const pair = await ordinaryPair()

  try {
    const pkg = await packDual("1", "ordinary")
    const installed = await pair.run({ ...pkg, action: "install" })
    const release = installed.desktop[0].selected
    expect(installed.entry).toBeUndefined()
    expect(installed.desktop).toEqual(installed.packages)
    expect(installed.desktop[0].enabled).toBe(false)
    expect(pair.desktop.policy.approved(pair.location, release)).toBe(true)
    expect(pair.server.policy.approved(pair.location, release)).toBe(true)
    expect(pair.state.capabilities).toEqual(release.capabilities)
    const calls = pair.state.calls
    await expect(pair.run({ ...release, action: "enable" })).rejects.toThrow("notAuthorized")
    expect(pair.desktop.store.list(pair.location)[0].enabled).toBe(false)
    expect(pair.server.store.list(pair.location)[0].enabled).toBe(false)
    expect(pair.desktop.store.pending(pair.location)).toEqual([])
    expect(pair.state.calls).toBe(calls)
    await expect(
      pair.manager.confirmWindow({
        ...channel,
        directory: pair.location.directory,
        location: pair.location,
        ...release,
        operation: "forged",
        ok: true,
      }),
    ).rejects.toThrow("notAuthorized")
  } finally {
    await pair.close()
  }
})

it("ordinary document activation remains available without admitting executable packages", async () => {
  const pair = await ordinaryPair()

  try {
    const pkg = await pack("1")
    await pair.run({ ...pkg, action: "install" })
    const enabled = await pair.run({ id: pkg.id, digest: pkg.digest, version: pkg.version, action: "enable" })
    expect(enabled.entry).toBeUndefined()
    expect(enabled.pending).toEqual([])
    expect(enabled.desktop).toEqual(enabled.packages)
    expect(enabled.desktop[0].enabled).toBe(true)
    expect(enabled.active).toEqual([pkg.digest])
  } finally {
    await pair.close()
  }
})

it("ordinary executable switch and restore are rejected before native confirmation or either selection changes", async () => {
  const pair = await ordinaryPair()

  try {
    const a = await packDual("1", "A")
    const b = await packDual("2", "B")
    await pair.run({ ...a, action: "install" })
    await pair.run({ ...b, action: "install" })

    // The fixture host admits existing activation; ordinary Desktop still has no execution admission.
    for (const step of [
      { action: "enable" as const, release: a },
      { action: "switch" as const, release: b },
    ]) {
      for (const database of [pair.desktop, pair.server]) {
        const plan = await database.prepare({
          instance: channel.instance,
          assertCurrent: () => {},
          command: {
            action: step.action,
            id: step.release.id,
            version: step.release.version,
            digest: step.release.digest,
            location: pair.location,
            before: database.store.list(pair.location)[0],
            operation: randomUUID(),
            confirmed: Date.now(),
            ...caller,
          },
        })

        plan.commit()
      }

      pair.state.active = [step.release.digest]
      const release = step.action === "enable" ? b : a
      const before = pair.desktop.store.list(pair.location)
      const calls = pair.state.calls
      const confirmations = pair.state.confirmations
      await expect(
        pair.run({
          id: release.id,
          version: release.version,
          digest: release.digest,
          action: step.action === "enable" ? "switch" : "restore",
        }),
      ).rejects.toThrow("notAuthorized")
      expect(pair.desktop.store.list(pair.location)).toEqual(before)
      expect(pair.server.store.list(pair.location)).toEqual(before)
      expect(pair.desktop.store.pending(pair.location)).toEqual([])
      expect(pair.state.calls).toBe(calls)
      expect(pair.state.confirmations).toBe(confirmations)
    }
  } finally {
    await pair.close()
  }
})

it("ordinary cancellation or a replaced private lease during confirmation grants no approval and writes neither selection", async () => {
  const pkg = await packDual("1", "canceled")

  for (const scenario of ["cancel", "lease"] as const) {
    const pair = await ordinaryPair()

    try {
      pair.state.confirm = scenario !== "cancel"

      if (scenario === "lease")
        pair.state.duringConfirm = () => {
          pair.state.authority = {}
        }

      await expect(pair.run({ ...pkg, action: "install" })).rejects.toThrow(
        scenario === "cancel" ? "canceled" : "connectionChanged",
      )
      const subject = { ...pkg, capabilities: ["window.settings", "server.rpc"] }
      expect(pair.desktop.policy.approved(pair.location, subject)).toBe(false)
      expect(pair.server.policy.approved(pair.location, subject)).toBe(false)
      expect(pair.desktop.store.list(pair.location)).toEqual([])
      expect(pair.server.store.list(pair.location)).toEqual([])
      expect(pair.desktop.store.pending(pair.location)).toEqual([])
      expect(pair.state.calls).toBe(0)
    } finally {
      await pair.close()
    }
  }
})

it("ordinary refusal retains explicit local approval and pending state; a lost successful install is never replayed", async () => {
  const pkg = await packDual("1", "pending")

  for (const failure of ["refused", "lost"] as const) {
    const pair = await ordinaryPair()

    try {
      pair.state[failure] = true
      await expect(pair.run({ ...pkg, action: "install" })).rejects.toThrow(failure === "refused" ? "refused" : "lost")
      const local = pair.desktop.store.list(pair.location)
      expect(local).toHaveLength(1)
      expect(local[0].enabled).toBe(false)
      expect(pair.desktop.policy.approved(pair.location, local[0].selected)).toBe(true)
      expect(pair.desktop.store.pending(pair.location)).toMatchObject(
        failure === "refused"
          ? [{ action: "install", digest: pkg.digest, error: "server_refused" }]
          : [{ action: "install", digest: pkg.digest }],
      )
      const calls = pair.state.calls
      await pair.run({ action: "list" })
      expect(pair.state.calls).toBe(calls)

      if (failure === "refused") {
        expect(pair.server.store.list(pair.location)).toEqual([])
        continue
      }

      pair.state.lost = false
      const reconciled = await pair.run({ id: pkg.id, version: pkg.version, digest: pkg.digest, action: "install" })
      expect(reconciled.desktop).toEqual(reconciled.packages)
      expect(reconciled.pending).toEqual([])
      expect(pair.state.calls).toBe(calls)
    } finally {
      await pair.close()
    }
  }
})

it("ordinary install recovery binds the originally confirmed directory or Git source", async () => {
  const pkg = await packDual("1", "resumable")

  const sources: LocalPackage.Origin[] = [
    { kind: "directory", builtFromSource: true },
    { kind: "git", repository: "file:///fixtures/pkg", ref: "main", commit: "a".repeat(40), builtFromSource: false },
  ]

  for (const origin of sources) {
    const pair = await ordinaryPair()

    try {
      pair.state.refused = true
      await expect(pair.run({ ...pkg, action: "install", origin })).rejects.toThrow("refused")
      pair.state.refused = false
      const retry = { action: "install" as const, id: pkg.id, version: pkg.version, digest: pkg.digest }
      await expect(pair.run({ ...retry, origin: { kind: "archive" } })).rejects.toThrow("unfinished")
      expect(pair.state.calls).toBe(1)
      const result = await pair.run(retry)
      expect(result.pending).toEqual([])
      expect(result.desktop).toEqual(result.packages)
      expect(result.packages[0]?.selected.origin).toEqual(origin)
      expect(pair.state.calls).toBe(2)
    } finally {
      await pair.close()
    }
  }
})

it("fresh native withdrawal atomically cancels an ordinary refused install or enable without repeating the remote write", async () => {
  for (const action of ["install", "enable"] as const) {
    const pair = await ordinaryPair()

    try {
      const pkg = action === "install" ? await packDual("1", "withdraw") : await pack("1")

      if (action === "enable") await pair.run({ ...pkg, action: "install" })
      pair.state.refused = true
      await expect(
        pair.run(
          action === "install" ? { ...pkg, action } : { id: pkg.id, version: pkg.version, digest: pkg.digest, action },
        ),
      ).rejects.toThrow("refused")
      const calls = pair.state.calls
      pair.state.refused = false

      const canceled = await pair.run({
        id: pkg.id,
        version: pkg.version,
        digest: pkg.digest,
        action: action === "install" ? "remove" : "disable",
      })

      expect(canceled.pending).toEqual([])
      expect(canceled.desktop).toEqual(canceled.packages)
      expect(pair.state.calls).toBe(calls)

      if (action === "install") {
        expect(canceled.desktop).toEqual([])
        expect(
          pair.desktop.policy.approved(pair.location, { ...pkg, capabilities: ["window.settings", "server.rpc"] }),
        ).toBe(false)
      }

      if (action === "enable") expect(canceled.desktop[0].enabled).toBe(false)
    } finally {
      await pair.close()
    }
  }
})

it("ordinary disable and remove retain the local pending fence after a lost remote receipt and reconcile without another write", async () => {
  for (const action of ["disable", "remove"] as const) {
    const pair = await ordinaryPair()

    try {
      const pkg = await pack("1")
      const selection = { id: pkg.id, digest: pkg.digest, version: pkg.version }
      await pair.run({ ...pkg, action: "install" })
      await pair.run({ ...selection, action: "enable" })
      pair.state.lost = true
      await expect(pair.run({ ...selection, action })).rejects.toThrow("lost")
      expect(pair.desktop.store.pending(pair.location)).toMatchObject([{ action, digest: pkg.digest }])
      const calls = pair.state.calls
      pair.state.lost = false
      await pair.run({ action: "list" })
      expect(pair.state.calls).toBe(calls)
      const reconciled = await pair.run({ ...selection, action })
      expect(reconciled.pending).toEqual([])
      expect(reconciled.desktop).toEqual(reconciled.packages)
      expect(pair.state.calls).toBe(calls)
    } finally {
      await pair.close()
    }
  }
})

it("ordinary fresh disable or restore replaces a refused document switch without an intermediate rollback", async () => {
  for (const action of ["disable", "restore"] as const) {
    const pair = await ordinaryPair()

    try {
      const a = await pack("1", "A")
      const b = await pack("2", "B")
      await pair.run({ ...a, action: "install" })
      await pair.run({ id: a.id, version: a.version, digest: a.digest, action: "enable" })
      await pair.run({ ...b, action: "install" })
      pair.state.refused = true
      await expect(pair.run({ id: b.id, version: b.version, digest: b.digest, action: "switch" })).rejects.toThrow(
        "refused",
      )
      expect(pair.desktop.store.pending(pair.location)).toMatchObject([{ action: "switch", digest: b.digest }])
      const calls = pair.state.calls
      pair.state.refused = false
      const selected = action === "restore" ? a : b
      const result = await pair.run({ id: selected.id, version: selected.version, digest: selected.digest, action })
      expect(result.pending).toEqual([])
      expect(result.desktop).toEqual(result.packages)
      expect(result.desktop[0].selected.digest).toBe(a.digest)
      expect(result.desktop[0].enabled).toBe(action === "restore")
      expect(pair.state.calls).toBe(calls + (action === "disable" ? 1 : 0))
    } finally {
      await pair.close()
    }
  }
})
