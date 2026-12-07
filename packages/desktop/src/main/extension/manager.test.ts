import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { extensionEnabled } from "@omnixa/gui-extensions/sdk/bridge"
import details from "../../../../gui-extensions/src/details/index"
import context from "../../../../gui-extensions/src/context/index"
import { openDatabase } from "../storage/database"
import { extension } from "../storage/schema"
import { archiveLimit, readArchive } from "./archive"
import { extensionAsset } from "./assets"
import { readEnableState } from "./enable-state"
import { ExtensionError } from "./error"
import { createLifecycle } from "./lifecycle"
import { createManager, PACKAGED_EXTENSION_BLOCKED } from "./manager"
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { createHash } from "node:crypto"
import { extensionFile } from "../storage/schema"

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
