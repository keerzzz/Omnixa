import { GuiExtension } from "@omnixa/schema/gui-extension"
import { Schema } from "effect"
import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { extensionEnabled } from "@omnixa/gui-extensions/sdk/bridge"
import details from "../../../../gui-extensions/src/details/index"
import context from "../../../../gui-extensions/src/context/index"
import { openDatabase } from "../storage/database"
import { extension, extensionFile } from "../storage/schema"
import { archiveLimit, readArchive } from "./archive"
import { extensionAsset } from "./assets"
import { readEnableState } from "./enable-state"
import { ExtensionError } from "./error"
import { createLifecycle } from "./lifecycle"
import { createManager, PACKAGED_EXTENSION_BLOCKED } from "./manager"
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { createHash } from "node:crypto"

test("previews exact archive bytes without replacing an installed version or evaluating entrypoints", async () => {
  const database = openDatabase(":memory:")
  const manager = createManager(database.db, () => false, [])
  database.db.insert(extension).values({ id: "preview-pilot", enabled: true, revision: "running-A" }).run()
  database.db
    .insert(extensionFile)
    .values({ extension_id: "preview-pilot", path: "index.js", data: Buffer.from("A") })
    .run()
  const before = {
    installed: database.db.select().from(extension).all(),
    files: database.db.select().from(extensionFile).all(),
  }
  const writer = new ZipWriter(new Uint8ArrayWriter())
  await writer.add(
    "manifest.json",
    new TextReader(
      JSON.stringify({
        schema: "omnixa.gui-extension/1",
        id: "preview-pilot",
        name: "Preview pilot",
        version: "2",
        renderer: "index.js",
        main: "main.js",
        imports: { renderer: [], main: [] },
      }),
    ),
  )
  const source = 'throw new Error("Archive entrypoints must not execute during preview")'
  await writer.add("index.js", new TextReader(source))
  await writer.add("main.js", new TextReader(source))
  const bytes = await writer.close()
  const expected = createHash("sha256").update(bytes).digest("hex")
  const preview = manager.preview(bytes)
  // The caller still owns this buffer. Changing it after preview begins cannot change the inspected package.
  bytes.fill(0)
  const result = await preview
  expect(result.manifest).toMatchObject({ id: "preview-pilot", version: "2", main: "main.js" })
  expect(result.contentDigest).toBe(expected)
  expect(result.files.map((file) => file.path).toSorted()).toEqual(["index.js", "main.js", "manifest.json"])
  expect(result.files.find((file) => file.path === "index.js")).toEqual({
    path: "index.js",
    byteLength: Buffer.byteLength(source),
    digest: createHash("sha256").update(source).digest("hex"),
  })
  expect(database.db.select().from(extension).all()).toEqual(before.installed)
  expect(database.db.select().from(extensionFile).all()).toEqual(before.files)
  database.close()
})

const local = {
  schema: "omnixa.local-package/1",
  id: "preview-pilot",
  name: "Preview pilot",
  version: "2",
  hostVersion: "0.0.28",
  capabilities: [],
  assets: [{ kind: "skill", path: "skills/notes/SKILL.md" }],
}
const notes = { "skills/notes/SKILL.md": "---\nname: notes\ndescription: Read notes\n---\nRead the supplied notes." }
const legacy = {
  schema: "omnixa.gui-extension/1",
  id: local.id,
  name: local.name,
  version: local.version,
  renderer: "index.js",
  imports: { renderer: [] },
} satisfies GuiExtension.Manifest
const sentinel = 'throw new Error("preview must never run package code")'

async function pack(manifest: object, files: Record<string, string>) {
  const writer = new ZipWriter(new Uint8ArrayWriter())
  await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
  for (const [name, content] of Object.entries(files)) await writer.add(name, new TextReader(content))
  return writer.close()
}

const cases: {
  name: string
  manifest: { schema: string } & Record<string, unknown>
  files: Record<string, string>
  missing?: string
  issues?: string[]
}[] = [
  { name: "missing renderer", manifest: legacy, files: {}, missing: "index.js" },
  {
    name: "missing Server entry",
    manifest: { ...local, server: { id: "org.notes", entry: "server.ts", imports: [] } },
    files: notes,
    missing: "server.ts",
  },
  { name: "missing asset", manifest: local, files: {}, missing: "skills/notes/SKILL.md" },
  { name: "document only", manifest: local, files: notes, issues: [] },
  {
    name: "extra code beside a document",
    manifest: local,
    files: { ...notes, "setup.py": "raise Exception()" },
    issues: ["unclassifiedFiles"],
  },
  {
    name: "invalid Skill metadata",
    manifest: local,
    files: { "skills/notes/SKILL.md": "---\nname: []\n---\ntext" },
    issues: ["invalidAsset"],
  },
  {
    name: "legacy with undeclared server and scripts",
    manifest: legacy,
    files: { "index.js": sentinel, "__main__.py": "raise Exception()", "server.ts": sentinel },
    issues: ["legacy", "unclassifiedFiles"],
  },
  { name: "incompatible host", manifest: { ...local, hostVersion: "0.0.27" }, files: notes, issues: ["hostMismatch"] },
  {
    name: "two declared entries",
    manifest: {
      ...local,
      assets: [],
      renderer: "renderer.cjs",
      imports: { renderer: [] },
      server: { id: "org.notes", entry: "server.ts", imports: [] },
    },
    files: { "renderer.cjs": sentinel, "server.ts": sentinel },
    issues: ["executable"],
  },
]

test.each(cases)("read-only package inspection: $name", async (input) => {
  const database = openDatabase(":memory:")
  const manager = createManager(database.db, () => false, [], { packaged: true, version: "0.0.28" })
  const bytes = await pack(input.manifest, input.files)
  try {
    if (input.missing) {
      await expect(manager.preview(bytes)).rejects.toMatchObject({ code: "missingEntry", message: input.missing })
    } else {
      const result = await manager.preview(bytes)
      expect(result).toMatchObject({ manifest: input.manifest, issues: input.issues, origin: { kind: "archive" } })
      expect(Schema.encodeSync(GuiExtension.Preview)(result)).toEqual(result)
      if (input.manifest.schema === local.schema)
        await expect(manager.install(bytes)).rejects.toMatchObject({ code: "invalidManifest" })
    }
  } finally {
    expect(database.db.select().from(extension).all()).toEqual([])
    expect(database.db.select().from(extensionFile).all()).toEqual([])
    database.close()
  }
})

test.each([
  { name: "unexpected entry", manifest: { ...local, shell: "run.sh" } },
  { name: "duplicate role", manifest: { ...local, assets: [...local.assets, ...local.assets] } },
  { name: "undeclared renderer imports", manifest: { ...local, renderer: "renderer.cjs" } },
  { name: "management without a server", manifest: { ...local, management: { page: "notes", rpc: "notes" } } },
  { name: "unsupported asset role", manifest: { ...local, assets: [{ kind: "script", path: "run.sh" }] } },
])("local package refuses $name", async (input) => {
  await expect(readArchive(await pack(input.manifest, notes))).rejects.toMatchObject({ code: "invalidManifest" })
})

test("reports unreadable local rows and incomplete legacy files without mutating them", async () => {
  const database = openDatabase(":memory:")
  const manager = createManager(database.db, () => false, [])
  database.db.insert(extension).values({ id: legacy.id, enabled: false, manifest: "{" }).run()
  const bytes = await pack(legacy, { "index.js": sentinel })
  expect((await manager.preview(bytes)).issues).toEqual(["legacy", "unknownInstallation"])
  database.db
    .update(extension)
    .set({ manifest: JSON.stringify(legacy) })
    .run()
  expect((await manager.preview(bytes)).issues).toEqual(["legacy", "unknownInstallation"])
  expect(database.db.select().from(extensionFile).all()).toEqual([])
  expect(manager.installed()[0].enabled).toBe(false)
  database.close()
})

test("an Agent with extra executable metadata is not a verified document", async () => {
  const bytes = await pack(
    { ...local, assets: [{ kind: "agent", path: "a.md" }] },
    { "a.md": "---\nkind: agent\nname: demo\ndescription: sample\nscript: run.sh\n---\nbody" },
  )
  expect((await readArchive(bytes)).issues).toEqual(["invalidAsset"])
})

test("archive paths must fit the preview wire contract before IPC", async () => {
  const bytes = await pack(local, { ...notes, ["a".repeat(1025)]: "text" })
  await expect(readArchive(bytes)).rejects.toMatchObject({ code: "invalidPath" })
})

test("the preview bridge still accepts the original GUI inspector response", () => {
  const result = { manifest: legacy, contentDigest: "a".repeat(64), files: [] }
  expect(Schema.decodeUnknownSync(GuiExtension.Preview)(result)).toEqual(result)
})

test("the preview wire limit does not change legacy installation or stored assets", async () => {
  const database = openDatabase(":memory:")
  const manager = createManager(database.db, () => false, [])
  const asset = "assets/".repeat(147) + "extra.txt"
  const bytes = await pack(legacy, { "index.js": sentinel, [asset]: "kept" })
  try {
    await expect(manager.preview(bytes)).rejects.toMatchObject({ code: "invalidPath" })
    expect(await manager.install(bytes)).toEqual(legacy)
    expect(manager.file(legacy.id, asset)?.toString()).toBe("kept")
    expect(manager.source(legacy.id)).toBe(sentinel)
  } finally {
    database.close()
  }
})

test("failed legacy replacement preserves the existing error code, selection, and content", async () => {
  const database = openDatabase(":memory:")
  const manager = createManager(database.db, () => false, [])
  try {
    await manager.install(await pack(legacy, { "index.js": sentinel }))
    manager.setEnabled(legacy.id, false)
    const before = manager.installed()
    const missing = await pack({ ...legacy, version: "3" }, {})
    await expect(manager.install(missing)).rejects.toMatchObject({ code: "invalidManifest" })
    await expect(manager.preview(missing)).rejects.toMatchObject({ code: "missingEntry", message: "index.js" })
    await expect(manager.install(await pack(local, notes))).rejects.toMatchObject({ code: "invalidManifest" })
    expect(manager.installed()).toEqual(before)
    expect(manager.source(legacy.id)).toBe(sentinel)
    expect(manager.enabled(legacy.id)).toBe(false)
  } finally {
    database.close()
  }
})

test("compares the actual legacy file tree without changing the installed version", async () => {
  const database = openDatabase(":memory:")
  const manager = createManager(database.db, () => false, [])
  const bytes = await pack(legacy, { "index.js": sentinel })
  await manager.install(bytes)
  const before = database.db.select().from(extension).all()
  expect(await manager.preview(bytes)).toMatchObject({ installedVersion: "2", issues: ["legacy"] })
  const changed = await manager.preview(await pack(legacy, { "index.js": "throw 42" }))
  expect(changed).toMatchObject({ installedVersion: "2", issues: ["legacy", "versionConflict"] })
  const update = await manager.preview(await pack({ ...legacy, version: "3" }, { "index.js": "throw 42" }))
  expect(update).toMatchObject({ installedVersion: "2", issues: ["legacy"] })
  expect(database.db.select().from(extension).all()).toEqual(before)
  expect(manager.source(legacy.id)).toBe(sentinel)
  database.close()
})

test.each([
  { name: "no setting", rows: [], expected: true },
  { name: "an old disabled setting", rows: [{ id: "older", enabled: false }], expected: false },
  { name: "an old enabled setting", rows: [{ id: "older", enabled: true }], expected: true },
  {
    name: "the newest old setting",
    rows: [
      { id: "older", enabled: false },
      { id: "previous", enabled: true },
    ],
    expected: true,
  },
  {
    name: "the current enabled setting",
    rows: [
      { id: "previous", enabled: false },
      { id: "current", enabled: true },
    ],
    expected: true,
  },
  {
    name: "the current disabled setting",
    rows: [
      { id: "previous", enabled: true },
      { id: "current", enabled: false },
    ],
    expected: false,
  },
])("both hosts resolve $name from real database rows, and a new setting wins", (input) => {
  const database = openDatabase(":memory:")
  const definition = { id: "current", legacy: ["previous", "older"] }
  const manager = createManager(database.db, () => false, [definition])
  input.rows.forEach((row) => database.db.insert(extension).values(row).run())

  expect(manager.enabled(definition.id)).toBe(input.expected)
  expect(extensionEnabled(definition, readEnableState(database.db.$client))).toBe(input.expected)

  const before = database.db.select().from(extension).all()

  manager.setEnabled(definition.id, !input.expected)
  expect(manager.enabled(definition.id)).toBe(!input.expected)
  expect(extensionEnabled(definition, readEnableState(database.db.$client))).toBe(!input.expected)
  expect(
    database.db
      .select()
      .from(extension)
      .all()
      .filter((row) => row.id !== definition.id),
  ).toEqual(before.filter((row) => row.id !== definition.id))
  database.close()
})

test.each([details, context])("$id preserves disabled state from its shipping legacy declaration", (definition) => {
  const database = openDatabase(":memory:")
  const manager = createManager(database.db, () => false, [definition])
  database.db.insert(extension).values({ id: definition.legacy[0], enabled: false }).run()

  expect(manager.enabled(definition.id)).toBe(false)
  expect(extensionEnabled(definition, readEnableState(database.db.$client))).toBe(false)
  database.close()
})

test("packaged loader gate blocks historical installed extensions on demand and startup while preserving read-only inventory", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omnixa-legacy-ext-"))
  const dbPath = path.join(root, "drafts.sqlite")
  const sentinelPath = path.join(root, "legacy-main-executed")
  try {
    const seeded = openDatabase(dbPath)
    const legacyManifest = {
      schema: "omnixa.gui-extension/1",
      id: "legacy-main-ext",
      name: "Legacy Main",
      version: "1.2.0",
      renderer: "renderer.js",
      main: "main.js",
      imports: { renderer: [], main: ["node:fs"] },
    }
    const disabledManifest = {
      schema: "omnixa.gui-extension/1",
      id: "legacy-disabled-ext",
      name: "Legacy Disabled",
      version: "0.5.0",
      renderer: "renderer.js",
      main: "main.js",
      imports: { renderer: [], main: ["node:fs"] },
    }
    seeded.db
      .insert(extension)
      .values([
        {
          id: legacyManifest.id,
          enabled: true,
          manifest: JSON.stringify(legacyManifest),
          revision: "rev-legacy-1",
        },
        {
          id: disabledManifest.id,
          enabled: false,
          manifest: JSON.stringify(disabledManifest),
          revision: "rev-legacy-2",
        },
      ])
      .run()
    seeded.db
      .insert(extensionFile)
      .values([
        {
          extension_id: legacyManifest.id,
          path: "main.js",
          data: Buffer.from(
            `require("node:fs").writeFileSync(${JSON.stringify(sentinelPath)}, "ran"); module.exports.default = () => {}`,
          ),
        },
        {
          extension_id: legacyManifest.id,
          path: "renderer.js",
          data: Buffer.from('export default () => { throw new Error("renderer executed") }'),
        },
        {
          extension_id: disabledManifest.id,
          path: "main.js",
          data: Buffer.from(
            `require("node:fs").writeFileSync(${JSON.stringify(sentinelPath)}, "disabled-ran"); module.exports.default = () => {}`,
          ),
        },
      ])
      .run()
    const before = {
      installed: seeded.db.select().from(extension).all(),
      files: seeded.db.select().from(extensionFile).all(),
    }
    seeded.close()

    const reopened = openDatabase(dbPath)
    const manager = createManager(reopened.db, () => false, [], { packaged: true })
    const logs: { message: string; data: Record<string, unknown> }[] = []
    const changes: number[] = []
    let evaluations = 0
    const lifecycle = createLifecycle({
      loader: (id) => {
        const entry = manager.loadMain(id)
        if (!entry) return undefined
        return () =>
          entry().then(() => {
            evaluations++
            return () => ({ ready: Promise.resolve(), setup: () => {} })
          })
      },
      enabled: (id) => manager.enabled(id),
      changed: () => void changes.push(changes.length + 1),
      log: (message, data) => logs.push({ message, data }),
    })

    // Before start, inventory already reports the enabled legacy record as blocked.
    expect(manager.listInstalled((id) => lifecycle.failure(id))).toEqual([
      {
        id: "legacy-main-ext",
        name: "Legacy Main",
        version: "1.2.0",
        builtin: false,
        enabled: true,
        revision: "rev-legacy-1",
        error: PACKAGED_EXTENSION_BLOCKED,
      },
      {
        id: "legacy-disabled-ext",
        name: "Legacy Disabled",
        version: "0.5.0",
        builtin: false,
        enabled: false,
        revision: "rev-legacy-2",
      },
    ])

    // On-demand activation ahead of start refuses at the loader boundary without evaluating main.js.
    await lifecycle.activate("legacy-main-ext")
    expect(existsSync(sentinelPath)).toBe(false)
    expect(evaluations).toBe(0)
    expect(lifecycle.failure("legacy-main-ext")).toBe(PACKAGED_EXTENSION_BLOCKED)

    // Startup activation across all installed records settles cleanly, keeps disabled records idle, and never runs main.js.
    await Promise.all(manager.installed().map((item) => lifecycle.activate(item.id)))
    expect(existsSync(sentinelPath)).toBe(false)
    expect(evaluations).toBe(0)
    expect(lifecycle.failure("legacy-main-ext")).toBe(PACKAGED_EXTENSION_BLOCKED)
    expect(lifecycle.failure("legacy-disabled-ext")).toBeUndefined()
    expect(logs.some((entry) => entry.data.id === "legacy-main-ext")).toBe(true)

    expect(() => manager.source("legacy-main-ext")).toThrow(ExtensionError)
    const assetResponse = extensionAsset(
      reopened.db,
      new Request("oc://extensions/legacy-main-ext/renderer.js"),
      new URL("oc://extensions/legacy-main-ext/renderer.js"),
      true,
    )
    expect(assetResponse.status).toBe(404)

    expect(reopened.db.select().from(extension).all()).toEqual(before.installed)
    expect(reopened.db.select().from(extensionFile).all()).toEqual(before.files)
    await lifecycle.dispose()
    reopened.close()
  } finally {
    // Bun's node:sqlite shim pins WAL files on Windows after close(); tolerate the leftover here as in storage.test.ts.
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
})

test("rejects archives whose decompressed stream exceeds archiveLimit despite spoofed ZIP size headers", async () => {
  const writer = new ZipWriter(new Uint8ArrayWriter())
  await writer.add(
    "manifest.json",
    new TextReader(
      JSON.stringify({
        schema: "omnixa.gui-extension/1",
        id: "zip-bomb",
        name: "Zip Bomb",
        version: "1.0.0",
        renderer: "index.js",
        imports: { renderer: [], main: [] },
      }),
    ),
  )
  await writer.add("index.js", new TextReader("export default {}"))
  const payload = new Uint8Array(archiveLimit + 4_096).fill(0x41)
  await writer.add("payload.bin", new Uint8ArrayReader(payload))
  const bytes = await writer.close()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  for (let offset = 0; offset + 30 <= bytes.byteLength; offset += 1) {
    const sig = view.getUint32(offset, true)
    if (sig === 0x04034b50 && view.getUint32(offset + 22, true) === payload.byteLength) {
      view.setUint32(offset + 22, 1, true)
    }
    if (sig === 0x02014b50 && view.getUint32(offset + 24, true) === payload.byteLength) {
      view.setUint32(offset + 24, 1, true)
    }
  }

  await expect(readArchive(bytes)).rejects.toMatchObject({ code: "tooLarge" })
})
