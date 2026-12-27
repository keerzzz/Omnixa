import { afterEach, beforeEach, expect, test } from "bun:test"
import { createHash, randomUUID } from "node:crypto"
import { DatabaseSync } from "node:sqlite"
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { Schema } from "effect"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Location } from "@omnixa/schema/location"
import { inspectArchive } from "../src/package-archive.js"
import { PackageStore } from "../src/package-store.js"

const decodeLocation = Schema.decodeUnknownSync(Location.PublicInfo)
const location = decodeLocation({
  directory: "/test/a",
  project: { id: "project", directory: "/test", canonical: "/test" },
})
const other = decodeLocation({ ...location, directory: "/test/b" })
const agent = `---
kind: agent
name: reader
description: Read notes
config: |
  permissions:
    - { action: "*", resource: "*", effect: deny }
    - { action: read, resource: "notes/*", effect: allow }
---
Read the supplied notes.`
const profile = `kind: custom-profile
name: Notes
description: Read notes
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
const documents = {
  schema: "omnixa.local-package/1",
  id: "example.notes",
  version: "1",
  hostVersion: "test",
  name: "Notes",
  assets: [
    { kind: "agent", path: "agents/reader.md" },
    { kind: "profile", path: "custom-profiles/team/notes.yaml" },
  ],
  capabilities: ["asset.agent", "asset.profile", "tool.read:notes/*"],
} satisfies GuiExtension.LocalPackage
const composer = {
  ...documents,
  renderer: "ui/open.cjs",
  imports: {
    renderer: [
      "@omnixa/gui-extensions/sdk",
      "solid-js",
      "solid-js/web",
      "@omnixa/ui/button",
      "@omnixa/ui/toast",
      "@omnixa/util/error",
    ],
  },
  capabilities: [...documents.capabilities, "window.session.composer.actions", "window.session.compose"],
}
const source = 'throw new Error("Inspection must never run this renderer")'
const assets = { "agents/reader.md": agent, "custom-profiles/team/notes.yaml": profile }
const files = { ...assets, [composer.renderer]: source }

async function pack(manifest: GuiExtension.LocalPackage = composer, contents: Record<string, string> = files) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
  for (const [path, text] of Object.entries(contents)) await writer.add(path, new TextReader(text))
  const bytes = await writer.close()
  const digest = createHash("sha256").update(bytes).digest("hex")
  return { bytes, key: { location, id: manifest.id, version: manifest.version, digest } }
}

function prepare(
  store: PackageStore,
  item: Awaited<ReturnType<typeof pack>>,
  action: LocalPackage.Verb,
  target = location,
) {
  return store.prepare(
    target,
    {
      ...item.key,
      location: target,
      action,
      before: store.list(target)[0] ?? null,
      operation: randomUUID(),
      window: 1,
      port: 2,
      confirmed: Date.now(),
    },
    action === "install" ? item.bytes : undefined,
  )
}

let db: DatabaseSync
beforeEach(() => {
  db = new DatabaseSync(":memory:")
})
afterEach(() => db.close())

test("only the approved archive can install disabled and expose its selected renderer after enable", async () => {
  const item = await pack()
  const preview = await inspectArchive(item.bytes, "preview")
  expect(preview.issues).toEqual(["executable"])
  expect(GuiExtension.composerKind(composer)).toBe(true)
  expect(
    GuiExtension.composerKind({ ...composer, capabilities: [...composer.capabilities, "unknown.permission"] }),
  ).toBe(false)
  expect(
    GuiExtension.composerKind({ ...composer, imports: { renderer: [...composer.imports.renderer, "unknown/module"] } }),
  ).toBe(false)
  expect(GuiExtension.composerKind({ ...composer, main: "main.cjs" })).toBe(false)
  expect(GuiExtension.installable({ ...preview, issues: ["executable"] }, item.key.digest)).toBe(true)
  expect(GuiExtension.installable({ ...preview, issues: ["executable"] }, "0".repeat(64))).toBe(false)
  expect(GuiExtension.installable({ ...preview, issues: undefined }, item.key.digest)).toBe(false)
  expect(GuiExtension.installable({ ...preview, issues: ["executable", "unclassifiedFiles"] }, item.key.digest)).toBe(
    false,
  )
  expect(GuiExtension.installable({ ...preview, installedVersion: "1" }, item.key.digest)).toBe(false)
  expect(preview.contentDigest).toBe(item.key.digest)
  await expect(inspectArchive(item.bytes)).rejects.toMatchObject({ code: "invalidManifest" })
  const ordinary = new PackageStore(db, "test")
  const mismatch = new PackageStore(db, "test", "0".repeat(64))
  await expect(prepare(ordinary, item, "install")).rejects.toThrow("invalidManifest")
  await expect(prepare(mismatch, item, "install")).rejects.toThrow("invalidManifest")
  expect(() => mismatch.export(location, item.key.digest)).toThrow("notFound")
  const approved = new PackageStore(db, "test", item.key.digest)
  expect(approved.list(location)).toEqual([])
  const install = await prepare(approved, item, "install")
  install.commit()
  expect(approved.enabled(location, item.key.id, item.key.digest)).toBe(false)
  await expect(approved.renderer(item.key)).rejects.toThrow()
  const enable = await prepare(approved, item, "enable")
  enable.commit()
  expect(approved.enabled(location, item.key.id, item.key.digest)).toBe(true)
  expect(await approved.renderer(item.key)).toEqual({ manifest: composer, source })
  expect(approved.export(location, item.key.digest)).toEqual(Buffer.from(item.bytes))
  expect(ordinary.enabled(location, item.key.id, item.key.digest)).toBe(false)
  expect(mismatch.enabled(location, item.key.id, item.key.digest)).toBe(false)
  expect(() => ordinary.export(location, item.key.digest)).toThrow("notAuthorized")
  expect(() => mismatch.export(location, item.key.digest)).toThrow("notAuthorized")
  await expect(ordinary.renderer(item.key)).rejects.toThrow("notAuthorized")
  await expect(mismatch.renderer(item.key)).rejects.toThrow("notAuthorized")
  await expect(approved.renderer({ ...item.key, location: other })).rejects.toThrow("notEnabled")
  await expect(approved.renderer({ ...item.key, id: "other.id" })).rejects.toThrow("notEnabled")
  const pendingRead = approved.renderer(item.key)
  const revoke = await prepare(ordinary, item, "disable")
  revoke.commit()
  await expect(pendingRead).rejects.toThrow("staleSelection")
  expect(approved.enabled(location, item.key.id, item.key.digest)).toBe(false)
  const remove = await prepare(ordinary, item, "remove")
  remove.commit()
  expect(approved.list(location)).toEqual([])
})

test("document archives remain installable without executable approval", async () => {
  const item = await pack(documents, assets)
  const preview = await inspectArchive(item.bytes)
  expect(preview.issues).toEqual([])
  expect(GuiExtension.documentKind(documents)).toBe("custom")
  expect(GuiExtension.installable(preview)).toBe(true)
  expect(GuiExtension.installable({ ...preview, installedVersion: "1" })).toBe(false)
  const store = new PackageStore(db, "test")
  const install = await prepare(store, item, "install")
  install.commit()
  expect(store.export(location, item.key.digest)).toEqual(Buffer.from(item.bytes))
})

test("Composer archives reject unreviewed capabilities, imports, entrypoints, and contents", async () => {
  const invalid: Array<[GuiExtension.LocalPackage, Record<string, string>, string]> = [
    [{ ...composer, capabilities: [...composer.capabilities, "unknown.permission"] }, files, "invalidManifest"],
    [
      { ...composer, imports: { renderer: [...composer.imports.renderer, "unknown/module"] } },
      files,
      "invalidManifest",
    ],
    [
      { ...composer, imports: { renderer: [...composer.imports.renderer, composer.imports.renderer[0]] } },
      files,
      "invalidManifest",
    ],
    [{ ...composer, main: "main.cjs" }, { ...files, "main.cjs": "module.exports = {}" }, "invalidManifest"],
    [
      { ...composer, server: { id: "server", entry: "server.cjs", imports: [] } },
      { ...files, "server.cjs": "module.exports = {}" },
      "invalidManifest",
    ],
    [{ ...composer, style: "style.css" }, { ...files, "style.css": "body {}" }, "invalidManifest"],
    [composer, { ...files, "other.cjs": "module.exports = {}" }, "invalidManifest"],
    [composer, { ...assets }, "missingEntry"],
    [composer, { ...files, [composer.renderer]: "export const =" }, "invalidModule"],
    [composer, { ...files, "agents/reader.md": "not an agent" }, "invalidManifest"],
  ]
  await Promise.all(
    invalid.map(async ([manifest, contents, error]) => {
      const item = await pack(manifest, contents)
      const store = new PackageStore(db, "test", item.key.digest)
      const pending = prepare(store, item, "install")
      if (error === "invalidModule" || error === "missingEntry")
        await expect(pending).rejects.toMatchObject({ code: error })
      else await expect(pending).rejects.toThrow(error)
      expect(store.list(location)).toEqual([])
    }),
  )
})

test.each(["disable", "remove"] as const)("a failed %s write cannot revive a withdrawn runtime", async (action) => {
  const store = new PackageStore(db, "test")
  const item = await pack(documents, assets)
  const install = await prepare(store, item, "install")
  install.commit()
  const current = store.capture(location, item.key.id, item.key.digest)
  expect(current()).toBe(false)
  const enable = await prepare(store, item, "enable")
  enable.commit()
  expect(current()).toBe(true)
  const withdrawal = await prepare(store, item, action)
  expect(current.signal.aborted).toBe(false)
  db.exec(`CREATE TEMP TRIGGER reject_selection BEFORE ${action === "remove" ? "DELETE" : "INSERT"}
    ON package_selection BEGIN SELECT RAISE(ABORT,'selectionFailed'); END`)
  expect(() => withdrawal.commit()).toThrow("selectionFailed")
  expect(store.list(location)[0]?.enabled).toBe(true)
  expect(current.signal.reason).toBe(action)
  expect(current()).toBe(false)
})

test("selection, recovery, and target checks remain scoped to the requested location", async () => {
  const store = new PackageStore(db, "test")
  const first = await pack({ ...documents, version: "1" }, assets)
  const installFirst = await prepare(store, first, "install")
  installFirst.commit()
  const enableFirst = await prepare(store, first, "enable")
  enableFirst.commit()
  const second = await pack({ ...documents, version: "2", name: "Notes 2" }, assets)
  const installSecond = await prepare(store, second, "install")
  installSecond.commit()
  expect(store.list(location)[0]).toMatchObject({
    selected: { digest: first.key.digest },
    candidate: { digest: second.key.digest },
    enabled: true,
  })
  const active = store.capture(location, first.key.id, first.key.digest)
  const candidate = store.capture(location, second.key.id, second.key.digest)
  const switchToSecond = await prepare(store, second, "switch")
  switchToSecond.commit()
  expect(active.signal.reason).toBe("switch")
  expect(candidate()).toBe(true)
  expect(store.list(location)[0]).toMatchObject({
    selected: { digest: second.key.digest },
    recovery: { digest: first.key.digest },
  })
  const restoreFirst = await prepare(store, first, "restore")
  restoreFirst.commit()
  expect(candidate.signal.reason).toBe("restore")
  expect(active()).toBe(false)
  expect(store.capture(location, first.key.id, first.key.digest)()).toBe(true)
  expect(store.list(location)[0]).toMatchObject({
    selected: { digest: first.key.digest },
    recovery: { digest: second.key.digest },
  })
  await expect(
    store.prepare(
      location,
      {
        ...first.key,
        location: other,
        action: "install",
        before: null,
        operation: randomUUID(),
        window: 1,
        port: 2,
        confirmed: Date.now(),
      },
      first.bytes,
    ),
  ).rejects.toThrow("staleSelection")
  expect(store.list(other)).toEqual([])
})

test("server-only packages declaring management.rpc install and enable while management.page still requires renderer and server", async () => {
  const server = {
    ...documents,
    id: "acme.pool",
    name: "Acme Pool",
    assets: [],
    capabilities: ["server.rpc"],
    server: { id: "acme.pool.server", entry: "server/index.js", imports: ["@omnixa/plugin"] },
    management: { rpc: "acme.pool.rpc" },
  } satisfies GuiExtension.LocalPackage
  const serverFiles = { "server/index.js": "export default {}\n" }
  const rpcOnly = await pack(server, serverFiles)
  const store = new PackageStore(db, "test", rpcOnly.key.digest)
  const install = await prepare(store, rpcOnly, "install")
  install.commit()
  const enable = await prepare(store, rpcOnly, "enable")
  enable.commit()
  expect(store.enabled(location, "acme.pool", rpcOnly.key.digest)).toBe(true)
  expect(store.list(location)[0]?.selected.management).toEqual({ rpc: "acme.pool.rpc" })

  const pageWithoutRenderer = await pack(
    { ...server, management: { rpc: "acme.pool.rpc", page: "acme.pool.page" } },
    serverFiles,
  )
  const pageStore = new PackageStore(db, "test", pageWithoutRenderer.key.digest)
  await expect(prepare(pageStore, pageWithoutRenderer, "install")).rejects.toMatchObject({ code: "invalidManifest" })
  const pageWithoutServer = await pack(
    { ...server, management: { rpc: "acme.pool.rpc", page: "acme.pool.page" }, server: undefined },
    serverFiles,
  )
  const serverlessStore = new PackageStore(db, "test", pageWithoutServer.key.digest)
  await expect(prepare(serverlessStore, pageWithoutServer, "install")).rejects.toMatchObject({
    code: "invalidManifest",
  })
})
