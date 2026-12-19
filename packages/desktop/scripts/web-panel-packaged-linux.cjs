const assert = require("node:assert/strict")
const { execFile } = require("node:child_process")
const { createHash } = require("node:crypto")
const { existsSync } = require("node:fs")
const { mkdir, readFile, stat, writeFile } = require("node:fs/promises")
const { createRequire } = require("node:module")
const path = require("node:path")
const { DatabaseSync } = require("node:sqlite")
const { promisify } = require("node:util")

const workspaceDir = process.env.OMNIXA_WEBPANEL_WORKSPACE || "/workspace"
const candidateDir = process.env.OMNIXA_WEBPANEL_CANDIDATE || "/candidate"
const resultsDir = process.env.OMNIXA_WEBPANEL_RESULTS || "/results"
const profileDir = process.env.OMNIXA_WEBPANEL_PROFILE || "/profile"
const scratchDir = process.env.OMNIXA_WEBPANEL_TMP || "/tmp"
const { _electron, expect } = createRequire(path.join(workspaceDir, "packages/app/package.json"))("@playwright/test")
const run = promisify(execFile)
const identityContract = createRequire(path.join(workspaceDir, "packages/desktop/package.json"))(
  path.join(workspaceDir, "packages/desktop/scripts/web-panel-packaged-identity.cjs"),
)

const binary = path.join(candidateDir, "ai.omnixa.desktop.dev")
const cli = path.join(candidateDir, "resources/omnixa-cli")
const home = path.join(profileDir, "home")
const output = path.join(resultsDir, "receipt.json")
const legacySentinel = path.join(scratchDir, "legacy-main-executed")
const mainBearingSentinel = path.join(scratchDir, "main-bearing-executed")
const line = String.fromCharCode(10)
const receipt = { passed: false, requests: [], pageErrors: [] }
const json = (value) => JSON.stringify(value, null, 2) + line

const command = async (...args) => (await run(cli, args, { cwd: home, timeout: 18000 })).stdout.trim()

const sha256File = async (file) =>
  createHash("sha256")
    .update(await readFile(file))
    .digest("hex")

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

const webPanelRows = (userData) => {
  const database = new DatabaseSync(path.join(userData, "drafts.sqlite"), { readOnly: true })
  try {
    const storageRows = database
      .prepare("SELECT * FROM web_panel_storage ORDER BY extension_id, content_digest, key")
      .all()
    return {
      artifacts: database
        .prepare("SELECT extension_id, content_digest, version FROM web_panel_artifact ORDER BY extension_id")
        .all(),
      grants: database
        .prepare(
          "SELECT extension_id, content_digest, granted_capabilities_json, revoked_at FROM web_panel_grant ORDER BY extension_id",
        )
        .all(),
      activations: database
        .prepare(
          "SELECT extension_id, active_digest, previous_digest, enabled, revision FROM web_panel_activation ORDER BY extension_id",
        )
        .all(),
      storage: storageRows.length,
      storageRows,
    }
  } finally {
    database.close()
  }
}

async function seedLegacyInventory(userData) {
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
    const insertExt = database.prepare("INSERT INTO extension (id, enabled, manifest, revision) VALUES (?, ?, ?, ?)")
    insertExt.run(legacyManifest.id, 1, JSON.stringify(legacyManifest), "legacy-rev-1")
    const insertFile = database.prepare("INSERT INTO extension_file (extension_id, path, data) VALUES (?, ?, ?)")
    const payload = Buffer.from(
      `require("node:fs").writeFileSync(${JSON.stringify(legacySentinel)}, "executed"); module.exports.default = () => { throw new Error("Legacy main must not run") }`,
    )
    insertFile.run(legacyManifest.id, "main.js", payload)
    insertFile.run(legacyManifest.id, "renderer.js", Buffer.from('throw new Error("Legacy renderer must not run")'))
  } finally {
    database.close()
  }
}

const PANEL_APP_JS = `(function () {
  window.__packagedPanelLoaded = true;
  window.__packagedBridge = { stage: "boot", mountID: null, epoch: null, ready: null, set: null, get: null };
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || data.type !== "omnixa:panel:init" || !event.ports || !event.ports[0]) return;
    var port = event.ports[0];
    var mountID = data.mountID;
    var epoch = data.epoch;
    window.__packagedBridge.mountID = mountID;
    window.__packagedBridge.epoch = epoch;
    var pending = {};
    function send(id, method, params) {
      var frame = { mountID: mountID, epoch: epoch, id: id, method: method };
      if (params !== undefined) frame.params = params;
      port.postMessage(frame);
    }
    port.onmessage = function (msg) {
      var reply = msg.data;
      if (!reply || !reply.id) return;
      var entry = pending[reply.id];
      if (entry) { delete pending[reply.id]; entry(reply); }
    };
    port.start();
    pending["ready-1"] = function (reply) {
      window.__packagedBridge.ready = reply;
      send("set-1", "panel.storage.set", { key: "journey", value: { ok: true, from: "packaged-journey" } });
      pending["set-1"] = function (setReply) {
        window.__packagedBridge.set = setReply;
        send("get-1", "panel.storage.get", { key: "journey" });
        pending["get-1"] = function (getReply) {
          window.__packagedBridge.get = getReply;
          window.__packagedBridge.stage = "done";
        };
      };
    };
    send("ready-1", "host.ready");
  });
})();`

async function artifactIdentity() {
  const entries = [
    "ai.omnixa.desktop.dev",
    "chrome-sandbox",
    "resources/app.asar",
    "resources/omnixa-cli",
    "resources/omnixa-cli.version",
  ]
  const files = []
  for (const relative of entries) {
    const absolute = path.join(candidateDir, relative)
    const info = await stat(absolute)
    files.push({
      path: relative,
      size: info.size,
      mode: info.mode & 0o7777,
      uid: info.uid,
      gid: info.gid,
      mtime: info.mtime.toISOString(),
      sha256: await sha256File(absolute),
      setuid: (info.mode & 0o4000) !== 0,
    })
  }
  return {
    candidateDir,
    files,
    cliVersion: (await readFile(path.join(candidateDir, "resources/omnixa-cli.version"), "utf8")).trim(),
  }
}

async function sourceIdentity() {
  const supplied = process.env.OMNIXA_WEBPANEL_SOURCE_IDENTITY
  if (!supplied) {
    throw new Error("OMNIXA_WEBPANEL_SOURCE_IDENTITY is required; the journey does not invent source identity")
  }
  return identityContract.loadSourceIdentity(supplied)
}

async function buildReceipt() {
  const supplied = process.env.OMNIXA_WEBPANEL_BUILD_RECEIPT
  if (!supplied) {
    throw new Error("OMNIXA_WEBPANEL_BUILD_RECEIPT is required; the journey requires a build provenance record")
  }
  return identityContract.loadBuildReceipt(supplied)
}

async function hostEnvironment() {
  const file = process.env.OMNIXA_WEBPANEL_HOST_ENVIRONMENT || path.join(resultsDir, "host-environment.json")
  if (!existsSync(file)) throw new Error(`host environment record is missing: ${file}`)
  return identityContract.readJson(file, "host environment").value
}

async function main() {
  // Fail closed on missing/invalid provenance before touching the candidate or launching Electron.
  const source = await sourceIdentity()
  const build = await buildReceipt()
  const host = await hostEnvironment()
  const { TextReader, Uint8ArrayWriter, ZipWriter } = createRequire(
    path.join(workspaceDir, "packages/desktop/package.json"),
  )("@zip.js/zip.js")
  const pack = async (files) => {
    const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
    for (const [name, content] of Object.entries(files)) await writer.add(name, new TextReader(content))
    return writer.close()
  }

  await mkdir(resultsDir, { recursive: true })
  await mkdir(scratchDir, { recursive: true })

  const validArchive = await pack({
    "manifest.json": JSON.stringify({
      schema: "omnixa.gui-extension/2",
      runtime: "web_panel",
      id: "closure.packaged",
      name: "Packaged closure panel",
      version: "1.0.0",
      webPanel: { entry: "index.html", slot: "side_panel", title: "Packaged closure" },
      capabilities: ["panel.storage"],
    }),
    "index.html": `<!doctype html><html><body><div id="packaged-panel">packaged-panel</div><script src="./app.js"></script></body></html>`,
    "app.js": PANEL_APP_JS,
  })
  const mainBearingArchive = await pack({
    "manifest.json": JSON.stringify({
      schema: "omnixa.gui-extension/2",
      runtime: "web_panel",
      id: "closure.main",
      name: "Main bearing panel",
      version: "1.0.0",
      webPanel: { entry: "index.html", slot: "side_panel", title: "Main bearing" },
      capabilities: [],
      main: "main.js",
    }),
    "index.html": `<!doctype html><html><body>bad</body></html>`,
    "main.js": `require("node:fs").writeFileSync(${JSON.stringify(mainBearingSentinel)}, "executed")`,
  })
  const validPath = path.join(scratchDir, "packaged-panel.ocdx")
  const managementPath = path.join(scratchDir, "management.ocdx")
  const managementArchive = await pack({
    "manifest.json": JSON.stringify({
      schema: "omnixa.gui-extension/2",
      runtime: "web_panel",
      id: "closure.management",
      name: "Management closure panel",
      version: "1.0.0",
      webPanel: { entry: "index.html", slot: "management_page", title: "Management closure" },
      capabilities: ["management.rpc"],
      management: {
        page: "controls",
        server: { id: "closure.server", packageID: "closure.backend" },
        rpc: { id: "closure.control", methods: ["read"] },
      },
    }),
    "index.html": "<!doctype html><body>Management page must not mount without a read grant</body>",
  })
  await writeFile(managementPath, managementArchive)
  const mainPath = path.join(scratchDir, "main-bearing.ocdx")
  await writeFile(validPath, validArchive)
  await writeFile(mainPath, mainBearingArchive)
  await writeFile(path.join(resultsDir, "packaged-panel.ocdx"), validArchive)
  receipt.archiveSHA256 = createHash("sha256").update(validArchive).digest("hex")

  receipt.artifact = await artifactIdentity()
  receipt.source = source
  receipt.build = build
  receipt.host = host
  const provenance = identityContract.validateBuildReceipt(receipt.build, {
    sourceIdentity: receipt.source,
    artifactIdentity: receipt.artifact,
  })
  if (!provenance.ok) {
    throw new Error(`candidate is not bound to the recorded build inputs:\n- ${provenance.errors.join("\n- ")}`)
  }
  if (
    process.env.OMNIXA_WEBPANEL_EXPECT_SOURCE_FINGERPRINT &&
    receipt.source.fingerprint !== process.env.OMNIXA_WEBPANEL_EXPECT_SOURCE_FINGERPRINT
  ) {
    throw new Error("current source identity does not match the frozen source fingerprint supplied to the journey")
  }
  if (
    process.env.OMNIXA_WEBPANEL_EXPECT_BUILD_INPUTS_FINGERPRINT &&
    receipt.source.buildInputs.fingerprint !== process.env.OMNIXA_WEBPANEL_EXPECT_BUILD_INPUTS_FINGERPRINT
  ) {
    throw new Error("current build inputs do not match the frozen build inputs fingerprint supplied to the journey")
  }
  receipt.provenance = {
    verified: true,
    buildStartedAt: receipt.build.startedAt,
    buildFinishedAt: receipt.build.finishedAt,
    buildInputsFingerprint: receipt.build.inputs.buildInputsFingerprint,
    sourceFingerprint: receipt.source.fingerprint,
    appDistFingerprint: receipt.build.inputs.appDistFingerprint,
    harnessFingerprint: receipt.build.inputs.harnessFingerprint,
    cliSha256: receipt.build.outputs.cli.sha256,
  }
  const allowUnsandboxedDev = process.env.OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV === "1"
  assert.equal(existsSync(path.join(candidateDir, "resources/app")), false, "Unexpected unpacked app in the candidate")
  const electronArgs = [
    ...(allowUnsandboxedDev ? ["--no-sandbox"] : []),
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--lang=en-US",
  ]
  receipt.launch = {
    electronArgs,
    osSandbox: !electronArgs.includes("--no-sandbox"),
    allowUnsandboxedDev,
    note: allowUnsandboxedDev
      ? "Electron launched with --no-sandbox because OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV=1; this is a dev fallback and not OS sandbox evidence."
      : "Electron launched without --no-sandbox.",
  }

  // An explicit runner marker is recorded so the receipt never claims a sandboxed runner without the wrapper.
  const runner = process.env.OMNIXA_WEBPANEL_RUNNER
  if (runner !== "bwrap" && runner !== "direct") {
    throw new Error("OMNIXA_WEBPANEL_RUNNER must be set by the packaged wrapper (bwrap or direct)")
  }
  if (receipt.host?.runner !== runner) {
    throw new Error(`host environment runner mismatch: expected ${runner}, recorded ${receipt.host?.runner}`)
  }

  const expectedUserData = path.join(profileDir, "config/ai.omnixa.desktop.dev")
  await seedLegacyInventory(expectedUserData)

  let application
  let page
  try {
    application = await _electron.launch({
      executablePath: binary,
      args: electronArgs,
      cwd: home,
      timeout: 60000,
    })
    receipt.identity = await application.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      version: app.getVersion(),
      pid: process.pid,
      executable: process.execPath,
      userData: app.getPath("userData"),
      appPath: app.getAppPath(),
      pilot: process.env.OMNIXA_PACKAGE_PILOT ?? null,
      locale: app.getLocale(),
      versions: {
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
      },
      mainArgv: process.argv,
    }))
    assert.equal(receipt.identity.packaged, true)
    assert.equal(receipt.identity.version, receipt.build.version)
    assert.equal(receipt.identity.appPath, path.join(candidateDir, "resources/app.asar"))
    assert.equal(receipt.identity.executable, binary)
    assert.equal(receipt.identity.userData, expectedUserData)
    assert.equal(receipt.identity.pilot, null)

    // Native confirmations are stubbed only in this test harness so the packaged flow can proceed unattended.
    await application.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    })

    page = await application.firstWindow({ timeout: 60000 })
    page.setDefaultTimeout(20000)
    page.on("pageerror", (error) => receipt.pageErrors.push(error.message))
    page.on("request", (request) => {
      if (!/^https?:/.test(request.url())) return
      let frameURL = null
      try {
        frameURL = request.frame()?.url() ?? null
      } catch {
        frameURL = null
      }
      const parsed = new URL(request.url())
      receipt.requests.push({ method: request.method(), host: parsed.host, path: parsed.pathname, frameURL })
    })
    await expect(page.locator("html")).toHaveAttribute("data-startup-covering", "false", { timeout: 60000 })
    assert.equal(existsSync(legacySentinel), false)
    const assetStatus = await page.evaluate(
      async () => (await fetch("oc://extensions/legacy-main-ext/renderer.js")).status,
    )
    assert.equal(assetStatus, 404)

    const openExtensionCenter = async () => {
      await page.keyboard.press("Control+,")
      const tab = page.getByRole("tab", { name: /扩展中心|Extension center/ })
      if (await tab.count()) await tab.first().click()
      else
        await page
          .getByText(/扩展中心|Extension center/, { exact: true })
          .first()
          .click()
      await expect(page.getByRole("heading", { name: /扩展中心|Extension center/, exact: true })).toBeVisible()
    }
    await openExtensionCenter()
    await expect(
      page.getByText(/Third-party extensions are blocked in packaged builds\./, { exact: false }).first(),
    ).toBeVisible()

    const section = page
      .getByRole("heading", { name: /隔离 Web Panel 扩展|Isolated web panels/, exact: false })
      .locator("..")
      .locator("..")
    await expect(section).toBeVisible()
    const zh = /隔离 Web Panel 扩展/.test(await page.locator("body").innerText())
    const text = zh
      ? {
          dir: "确认绑定的目标目录",
          preview: "只读预览扩展包",
          install: "安装候选版（保持停用）",
          authorizeEnable: "授权并启用",
          disable: "停用",
          disabled: "已停用",
          enabled: "已启用",
          blocked: "已阻断",
        }
      : {
          dir: "Confirmation target directory",
          preview: "Preview web panel",
          install: "Install candidate (disabled)",
          authorizeEnable: "Authorize & enable",
          disable: "Disable",
          disabled: "Disabled",
          enabled: "Enabled",
          blocked: "Blocked",
        }
    const homeLabel = zh ? /^(主页|首頁)$/ : /^Home$/
    const reviewToggleLabel = zh ? /^(切换审查|切換檢閱)$/ : /^Toggle review$/
    await section.getByLabel(text.dir, { exact: true }).fill(home)
    const fileInput = section.locator('input[type="file"]')
    await fileInput.setInputFiles(validPath)
    await section.getByRole("button", { name: text.preview, exact: true }).click()
    await expect(section.getByText(receipt.archiveSHA256)).toBeVisible()

    // A /2 archive that still declares `main` is rejected at preview in the packaged app.
    await fileInput.setInputFiles(mainPath)
    await section.getByRole("button", { name: text.preview, exact: true }).click()
    await expect(section.getByRole("alert")).toBeVisible()
    assert.equal(existsSync(mainBearingSentinel), false)

    // Re-preview and install the valid /2 archive (disabled), then authorize & enable through native confirmation.
    await fileInput.setInputFiles(validPath)
    await section.getByRole("button", { name: text.preview, exact: true }).click()
    await expect(section.getByText(receipt.archiveSHA256)).toBeVisible()
    await section.getByRole("button", { name: text.install, exact: true }).click()
    await expect(section.getByText(text.disabled, { exact: true }).first()).toBeVisible()
    receipt.afterInstall = webPanelRows(receipt.identity.userData)
    assert.equal(receipt.afterInstall.artifacts.length, 1)
    assert.equal(receipt.afterInstall.artifacts[0].extension_id, "closure.packaged")
    assert.equal(receipt.afterInstall.grants.length, 0)
    assert.equal(receipt.afterInstall.activations[0].enabled, 0)
    assert.equal(receipt.afterInstall.activations[0].revision, 1)
    assert.equal(receipt.afterInstall.storage, 0)

    await section.getByRole("button", { name: text.authorizeEnable, exact: true }).click()
    await expect(section.getByText(text.enabled, { exact: true }).first()).toBeVisible()
    receipt.afterEnable = webPanelRows(receipt.identity.userData)
    assert.equal(receipt.afterEnable.grants.length, 1)
    assert.equal(receipt.afterEnable.activations.length, 1)
    assert.equal(receipt.afterEnable.activations[0].enabled, 1)
    assert.equal(receipt.afterEnable.activations[0].active_digest, receipt.archiveSHA256)
    assert.equal(receipt.afterEnable.activations[0].revision, 2)
    assert.equal(receipt.afterEnable.storage, 0)

    // Create a session through the real sidecar HTTP API (Node side), then mount the enabled panel in the real UI.
    const sidecarUrl = await command("service", "status")
    assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(sidecarUrl), `Unexpected sidecar URL: ${sidecarUrl}`)
    const sidecarPassword = await command("service", "get", "password")
    const authorization = `Basic ${Buffer.from(`omnixa:${sidecarPassword}`).toString("base64")}`
    const createUrl = new URL("/api/session", sidecarUrl)
    createUrl.searchParams.set("location[directory]", home)
    const createResponse = await fetch(createUrl, {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify({ title: "Packaged panel session", mode: "coding", location: { directory: home } }),
      signal: AbortSignal.timeout(18000),
    })
    const createBody = await createResponse.text()
    assert.equal(createResponse.status, 200, `Session creation failed: ${createBody}`)
    const created = JSON.parse(createBody).data
    assert.equal(typeof created.id, "string")
    receipt.session = { id: created.id, createdStatus: createResponse.status }

    await page.getByRole("button", { name: homeLabel }).click()
    const row = page.locator(`[data-component="home-session-row-container"][data-session-id="${created.id}"]`)
    await expect(row).toBeVisible({ timeout: 30000 })
    await row.locator('[data-component="home-session-row"]').click()
    const toggle = page.getByRole("button", { name: reviewToggleLabel })
    await expect(toggle).toBeVisible({ timeout: 30000 })
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click()
    await expect(page.locator("#review-panel")).toBeVisible()
    const panelTab = page.locator("#review-panel").getByRole("tab", { name: "Packaged closure", exact: true })
    await expect(panelTab).toBeVisible({ timeout: 30000 })
    await panelTab.click()

    const iframe = page.locator('[data-slot="web-panel-host"] iframe')
    await expect(iframe).toBeVisible({ timeout: 30000 })
    const frameAttributes = {
      sandbox: await iframe.getAttribute("sandbox"),
      referrerPolicy: await iframe.getAttribute("referrerpolicy"),
      src: await iframe.getAttribute("src"),
      title: await iframe.getAttribute("title"),
    }
    assert.equal(frameAttributes.sandbox, "allow-scripts")
    assert.equal(frameAttributes.referrerPolicy, "no-referrer")
    assert.match(frameAttributes.src, /^oc:\/\/ext-panel\/[0-9a-f]{64}\/index\.html$/)
    assert.equal(frameAttributes.title, "Packaged closure")

    const panelFrameUrl = frameAttributes.src
    await expect.poll(() => page.frames().map((frame) => frame.url()), { timeout: 30000 }).toContain(panelFrameUrl)
    const panelFrame = page.frames().find((frame) => frame.url() === panelFrameUrl)
    assert.ok(panelFrame, "Panel iframe frame was not found")

    await expect
      .poll(
        async () => {
          try {
            return await panelFrame.evaluate(() => window.__packagedBridge?.stage ?? null)
          } catch {
            return null
          }
        },
        { timeout: 30000 },
      )
      .toBe("done")
    const panelLoaded = await panelFrame.evaluate(() => window.__packagedPanelLoaded)
    const bridge = await panelFrame.evaluate(() => window.__packagedBridge)
    assert.equal(panelLoaded, true)
    assert.equal(bridge.mountID.length > 0, true)
    assert.equal(bridge.epoch, 1)
    assert.equal(bridge.ready.mountID, bridge.mountID)
    assert.equal(bridge.ready.epoch, bridge.epoch)
    assert.equal(bridge.ready.ok, true)
    assert.deepEqual(bridge.ready.result.capabilities, ["panel.storage"])
    assert.equal(bridge.set.mountID, bridge.mountID)
    assert.equal(bridge.set.epoch, bridge.epoch)
    assert.equal(bridge.set.ok, true)
    assert.equal(bridge.get.mountID, bridge.mountID)
    assert.equal(bridge.get.epoch, bridge.epoch)
    assert.equal(bridge.get.ok, true)
    assert.equal(bridge.get.result.found, true)
    assert.deepEqual(bridge.get.result.value, { ok: true, from: "packaged-journey" })

    receipt.mount = {
      frameUrl: panelFrameUrl,
      frameAttributes,
      panelLoaded,
      bridge,
      frames: page.frames().map((frame) => frame.url()),
    }
    receipt.afterMount = webPanelRows(receipt.identity.userData)
    assert.equal(receipt.afterMount.storage, 1)
    const storedRow = receipt.afterMount.storageRows[0]
    assert.equal(storedRow.extension_id, "closure.packaged")
    assert.equal(storedRow.content_digest, receipt.archiveSHA256)
    assert.equal(storedRow.key, "journey")
    assert.deepEqual(JSON.parse(storedRow.value_json), { ok: true, from: "packaged-journey" })
    assert.equal(storedRow.byte_length, Buffer.byteLength(storedRow.value_json))

    await page.screenshot({
      path: path.join(resultsDir, "packaged-web-panel-mounted.png"),
      animations: "disabled",
      fullPage: true,
    })

    // Disable through the extension center; the artifact, grant, and storage rows remain while activation stops.
    await page.getByRole("button", { name: homeLabel }).click()
    await openExtensionCenter()
    await section.getByRole("button", { name: text.disable, exact: true }).click()
    await expect(section.getByText(text.disabled, { exact: true }).first()).toBeVisible()
    receipt.afterDisable = webPanelRows(receipt.identity.userData)
    assert.equal(receipt.afterDisable.artifacts.length, 1)
    assert.equal(receipt.afterDisable.grants.length, 1)
    assert.equal(receipt.afterDisable.activations[0].enabled, 0)
    assert.equal(receipt.afterDisable.activations[0].revision, 3)
    assert.equal(receipt.afterDisable.storage, 1)
    assert.deepEqual(receipt.afterDisable.storageRows, receipt.afterMount.storageRows)
    const disabledEntryStatus = await page.evaluate(async (url) => (await fetch(url)).status, panelFrameUrl)
    receipt.afterDisable.entryStatus = disabledEntryStatus
    assert.equal(disabledEntryStatus, 404)

    // Re-entering the session must not remount the disabled panel or expose an old nonce.
    await page.getByRole("button", { name: homeLabel }).click()
    const rowAfterDisable = page.locator(
      `[data-component="home-session-row-container"][data-session-id="${created.id}"]`,
    )
    await expect(rowAfterDisable).toBeVisible({ timeout: 30000 })
    await rowAfterDisable.locator('[data-component="home-session-row"]').click()
    const toggleAfterDisable = page.getByRole("button", { name: reviewToggleLabel })
    await expect(toggleAfterDisable).toBeVisible({ timeout: 30000 })
    if ((await toggleAfterDisable.getAttribute("aria-expanded")) !== "true") await toggleAfterDisable.click()
    await expect(page.locator("#review-panel")).toBeVisible()
    receipt.afterDisableReopen = {
      tabCount: await page.locator("#review-panel").getByRole("tab", { name: "Packaged closure", exact: true }).count(),
      iframeCount: await page.locator('[data-slot="web-panel-host"] iframe').count(),
      frameUrls: page.frames().map((frame) => frame.url()),
    }
    assert.equal(receipt.afterDisableReopen.tabCount, 0)
    assert.equal(receipt.afterDisableReopen.iframeCount, 0)
    assert.equal(
      receipt.afterDisableReopen.frameUrls.some((url) => url.startsWith("oc://ext-panel/")),
      false,
    )

    // The ordinary packaged service has no management read grant, even after UI activation.
    await openExtensionCenter()
    await section.getByLabel(text.dir, { exact: true }).fill(home)
    await fileInput.setInputFiles(managementPath)
    await section.getByRole("button", { name: text.preview, exact: true }).click()
    const managementDigest = createHash("sha256").update(managementArchive).digest("hex")
    await expect(section.getByText(managementDigest)).toBeVisible()
    await section.getByRole("button", { name: text.install, exact: true }).click()
    const card = section
      .locator("div.rounded-md")
      .filter({ has: page.getByText("closure.management", { exact: true }) })
    await card.getByRole("button", { name: text.authorizeEnable, exact: true }).click()
    await expect(card.getByText(text.enabled, { exact: true })).toBeVisible()
    const manage = card.getByRole("button", { name: zh ? "管理" : "Manage", exact: true })
    await expect(card.locator("select option:checked")).toContainText(home)
    await manage.click()
    await expect(card.getByRole("alert")).toContainText("management_read_unavailable")
    const iframeCount = await page.locator('[data-slot="web-panel-management"] iframe').count()
    assert.equal(iframeCount, 0)
    assert.equal(
      page.frames().some((frame) => frame.url().startsWith("oc://ext-panel/")),
      false,
    )
    await card.getByRole("button", { name: text.disable, exact: true }).click()
    await expect(card.getByText(text.disabled, { exact: true })).toBeVisible()
    await expect(manage).toHaveCount(0)
    const afterManagement = webPanelRows(receipt.identity.userData)
    const activation = afterManagement.activations.find((row) => row.extension_id === "closure.management")
    assert.equal(activation?.enabled, 0)
    assert.equal(activation.revision, 3)
    assert.deepEqual(afterManagement.storageRows, receipt.afterDisable.storageRows)
    receipt.management = {
      archiveSHA256: managementDigest,
      reason: "management_read_unavailable",
      iframeCount,
      activation,
    }

    receipt.legacyGate = {
      sentinelTriggered: existsSync(legacySentinel),
      mainBearingSentinelTriggered: existsSync(mainBearingSentinel),
      assetStatus,
      installed: extensionRows(receipt.identity.userData).installed.map((row) => ({
        id: row.id,
        enabled: row.enabled,
      })),
    }
    receipt.writeRequests = receipt.requests.filter((request) => !["GET", "HEAD", "OPTIONS"].includes(request.method))
    receipt.panelRequests = receipt.requests.filter((request) => request.frameURL?.startsWith("oc://ext-panel/"))
    receipt.externalRequests = receipt.requests.filter(
      (request) => !["127.0.0.1", "localhost", "::1"].includes(request.host.split(":")[0]),
    )
    assert.deepEqual(receipt.panelRequests, [])
    assert.deepEqual(receipt.externalRequests, [])
    for (const request of receipt.writeRequests) {
      // Writes observed during the session screen belong to the host renderer; the isolated panel frame
      // performs no HTTP writes of its own.
      assert.equal(request.frameURL, "oc://renderer/index.html")
    }
    assert.deepEqual(receipt.pageErrors, [])
    await page.screenshot({
      path: path.join(resultsDir, "packaged-web-panel.png"),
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
    await command("service", "stop").catch(() => {})
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
