const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const { existsSync } = require("node:fs")
const { mkdir, readFile, writeFile } = require("node:fs/promises")
const { createRequire } = require("node:module")
const path = require("node:path")
const { DatabaseSync } = require("node:sqlite")

const workspaceDir = process.env.OMNIXA_PREVIEW_WORKSPACE || "/workspace"
const candidateDir = process.env.OMNIXA_PREVIEW_CANDIDATE || "/candidate"
const resultsDir = process.env.OMNIXA_PREVIEW_RESULTS || "/results"
const profileDir = process.env.OMNIXA_PREVIEW_PROFILE || "/profile"
const scratchDir = process.env.OMNIXA_PREVIEW_TMP || "/tmp"
const { _electron, expect } = createRequire(path.join(workspaceDir, "packages/app/package.json"))("@playwright/test")

const binary = path.join(candidateDir, "ai.omnixa.desktop.dev")
const output = path.join(resultsDir, "receipt.json")
const legacySentinel = path.join(scratchDir, "legacy-main-executed")
const blockedMessage = "Third-party extensions are blocked in packaged builds."
const line = String.fromCharCode(10)
const receipt = { passed: false, requests: [], pageErrors: [] }
const json = (value) => JSON.stringify(value, null, 2) + line
const seedLegacyInventory = async (userData) => {
  await mkdir(userData, { recursive: true })
  const database = new DatabaseSync(path.join(userData, "drafts.sqlite"))
  try {
    database.exec("CREATE TABLE IF NOT EXISTS migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL)")
    const migrations = [
      [
        "20260906234153_drafts",
        "CREATE TABLE `blob` (`id` text PRIMARY KEY, `data` blob NOT NULL); CREATE TABLE `document` (`key` text PRIMARY KEY, `value` text NOT NULL);",
      ],
      [
        "20260906234220_state",
        "CREATE TABLE `state` (`name` text NOT NULL, `key` text NOT NULL, `value` text NOT NULL, `updated_at` integer NOT NULL, CONSTRAINT `state_pk` PRIMARY KEY(`name`, `key`));",
      ],
      ["20260907031611_blob-touched", "ALTER TABLE `blob` ADD `touched_at` integer DEFAULT 0 NOT NULL;"],
      [
        "20260930041551_extension",
        "CREATE TABLE `extension` (`id` text PRIMARY KEY, `enabled` integer DEFAULT true NOT NULL, `manifest` text, `revision` text); CREATE TABLE `extension_file` (`extension_id` text NOT NULL, `path` text NOT NULL, `data` blob NOT NULL, CONSTRAINT `extension_file_pk` PRIMARY KEY(`extension_id`, `path`));",
      ],
    ]
    const recordMigration = database.prepare("INSERT INTO migration (id, time_completed) VALUES (?, ?)")
    for (const [id, sql] of migrations) {
      database.exec(sql)
      recordMigration.run(id, 1796000000000)
    }
    const legacyManifest = {
      schema: "omnixa.gui-extension/1",
      id: "legacy-main-ext",
      name: "Legacy Main",
      version: "0.9.0",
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
    const insertExt = database.prepare("INSERT INTO extension (id, enabled, manifest, revision) VALUES (?, ?, ?, ?)")
    insertExt.run(legacyManifest.id, 1, JSON.stringify(legacyManifest), "legacy-rev-1")
    insertExt.run(disabledManifest.id, 0, JSON.stringify(disabledManifest), "legacy-rev-2")
    const insertFile = database.prepare("INSERT INTO extension_file (extension_id, path, data) VALUES (?, ?, ?)")
    const payload = Buffer.from(
      `require("node:fs").writeFileSync(${JSON.stringify(legacySentinel)}, "executed"); module.exports.default = () => { throw new Error("Legacy main must not run") }`,
    )
    insertFile.run(legacyManifest.id, "main.js", payload)
    insertFile.run(legacyManifest.id, "renderer.js", Buffer.from('throw new Error("Legacy renderer must not run")'))
    insertFile.run(disabledManifest.id, "main.js", payload)
  } finally {
    database.close()
  }
}
const extensionRows = (userData) => {
  const database = new DatabaseSync(path.join(userData, "drafts.sqlite"), { readOnly: true })
  try {
    return {
      installed: database.prepare("SELECT * FROM extension ORDER BY id").all(),
      files: database
        .prepare("SELECT extension_id, path, length(data) AS bytes FROM extension_file ORDER BY extension_id, path")
        .all(),
    }
  } finally {
    database.close()
  }
}

async function main() {
  const { TextReader, Uint8ArrayWriter, ZipWriter } = createRequire(
    path.join(workspaceDir, "packages/desktop/package.json"),
  )("@zip.js/zip.js")
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const manifest = {
    schema: "omnixa.gui-extension/1",
    id: "closure-preview",
    name: "Closure preview",
    version: "1.0.0",
    renderer: "renderer.js",
    main: "main.js",
    imports: { renderer: [], main: [] },
  }
  await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
  for (const entryPath of ["renderer.js", "main.js"]) {
    await writer.add(entryPath, new TextReader('throw new Error("Package preview must not execute entrypoints")'))
  }
  const fixture = await writer.close()
  const previewFixturePath = path.join(scratchDir, "preview-fixture.ocdx")
  await writeFile(previewFixturePath, fixture)
  await writeFile(path.join(resultsDir, "preview-fixture.ocdx"), fixture)
  receipt.archiveSHA256 = createHash("sha256").update(fixture).digest("hex")
  const expectedUserData = path.join(profileDir, "config/ai.omnixa.desktop.dev")
  await seedLegacyInventory(expectedUserData)
  const seeded = extensionRows(expectedUserData)
  const started = performance.now()
  let application
  let page
  try {
    application = await _electron.launch({
      executablePath: binary,
      args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--lang=en-US"],
      cwd: path.join(profileDir, "home"),
      timeout: 45000,
    })
    receipt.identity = await application.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      version: app.getVersion(),
      pid: process.pid,
      executable: process.execPath,
      userData: app.getPath("userData"),
    }))
    assert.equal(receipt.identity.packaged, true)
    assert.equal(receipt.identity.executable, binary)
    assert.equal(receipt.identity.userData, expectedUserData)
    assert.equal(
      (await readFile(path.join(candidateDir, "resources/omnixa-cli.version"), "utf8")).trim(),
      receipt.identity.version,
    )
    page = await application.firstWindow({ timeout: 45000 })
    page.setDefaultTimeout(15000)
    page.on("pageerror", (error) => receipt.pageErrors.push(error.message))
    page.on("request", (request) => {
      if (/^https?:/.test(request.url()))
        receipt.requests.push({ method: request.method(), path: new URL(request.url()).pathname })
    })
    await expect(page.locator("html")).toHaveAttribute("data-startup-covering", "false", { timeout: 45000 })
    receipt.launchToUncoveredMs = performance.now() - started
    assert.equal(existsSync(legacySentinel), false)
    const assetStatus = await page.evaluate(async () => {
      const response = await fetch("oc://extensions/legacy-main-ext/renderer.js")
      return response.status
    })
    assert.equal(assetStatus, 404)
    await page.keyboard.press("Control+,")
    await page.getByRole("tab", { name: "Extension center", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Extension center", exact: true })).toBeVisible()
    const form = page.getByRole("form", { name: "Preview package", exact: true })
    await expect(form).toBeVisible()
    const installed = page.getByRole("region", { name: "Extensions", exact: true })
    await expect(installed.getByRole("switch")).toHaveCount(0)
    await expect(installed.getByRole("button", { name: "Reload", exact: true })).toHaveCount(0)
    await expect(installed.getByText("legacy-main-ext", { exact: true })).toBeVisible()
    await expect(installed.getByText(blockedMessage, { exact: true })).toBeVisible()
    await expect(installed.getByText("legacy-disabled-ext", { exact: true })).toBeVisible()
    const before = extensionRows(receipt.identity.userData)
    assert.deepEqual(before, seeded)
    const requestCount = receipt.requests.length
    await form.getByLabel("Local extension package", { exact: true }).setInputFiles(previewFixturePath)
    await expect(page.getByRole("region", { name: "Package preview", exact: true })).toHaveCount(0)
    assert.deepEqual(extensionRows(receipt.identity.userData), before)
    await form.getByRole("button", { name: "Preview package", exact: true }).click()
    const result = page.getByRole("region", { name: "Package preview", exact: true })
    await expect(result.getByText(receipt.archiveSHA256, { exact: true })).toBeVisible()
    await expect(result.getByText("closure-preview", { exact: true })).toBeVisible()
    await expect(result.getByText("Third-party main-process code is blocked.", { exact: true })).toBeVisible()
    await result.getByText("Files and SHA-256 hashes", { exact: true }).click()
    await expect(result.getByText("renderer.js", { exact: true })).toHaveCount(2)
    assert.deepEqual(extensionRows(receipt.identity.userData), before)
    assert.equal(existsSync(legacySentinel), false)
    const writes = receipt.requests
      .slice(requestCount)
      .filter((request) => !["GET", "HEAD", "OPTIONS"].includes(request.method))
    assert.deepEqual(writes, [])
    assert.deepEqual(receipt.pageErrors, [])
    receipt.legacyGate = {
      sentinelTriggered: existsSync(legacySentinel),
      assetStatus,
      seededInstalled: seeded.installed.map((row) => ({ id: row.id, enabled: row.enabled })),
    }
    receipt.preview = { before, after: extensionRows(receipt.identity.userData), writes }
    await page.screenshot({
      path: path.join(resultsDir, "package-preview.png"),
      animations: "disabled",
      fullPage: true,
    })
    receipt.passed = true
  } catch (error) {
    receipt.failure = { message: error.message, stack: error.stack }
    if (page) {
      await writeFile(
        path.join(resultsDir, "failure-body.txt"),
        await page
          .locator("body")
          .innerText()
          .catch(() => "unavailable"),
      )
      await page.screenshot({ path: path.join(resultsDir, "failure.png"), fullPage: true }).catch(() => {})
    }
    throw error
  } finally {
    await writeFile(output, json(receipt))
    if (application) await application.close()
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
