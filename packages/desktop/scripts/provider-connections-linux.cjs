const assert = require("node:assert/strict")
const { execFile, spawn } = require("node:child_process")
const { mkdir, writeFile, readFile, readlink } = require("node:fs/promises")
const { createServer } = require("node:http")
const { createRequire } = require("node:module")
const { networkInterfaces } = require("node:os")
const { promisify, stripVTControlCharacters } = require("node:util")

const { _electron, expect } = createRequire("/workspace/packages/app/package.json")("@playwright/test")
const run = promisify(execFile)
const binary = "/candidate/ai.omnixa.desktop.dev"
const cli = "/candidate/resources/omnixa-cli"
const home = "/profile/home"
const providerID = "127-0-0-1"
const providerName = "127.0.0.1"
const customLabel = (account) => (account === "A" ? "Connection 1" : "Connection 2")
const command = async (...args) => (await run(cli, args, { cwd: home, timeout: 18000 })).stdout.trim()

async function modelReceiver() {
  const listings = []
  const generations = []
  const rejected = []
  const errors = []
  const server = createServer(async (request, response) => {
    try {
      const account =
        request.headers.authorization === "Bearer native-fixture-a"
          ? "A"
          : request.headers.authorization === "Bearer native-fixture-b"
            ? "B"
            : undefined
      if (!account) {
        rejected.push({ path: request.url, account: "unknown" })
        response.writeHead(401)
        response.end("Unknown fixture credential")
        return
      }
      if (request.method === "GET" && request.url === "/v1/models") {
        listings.push({ path: request.url, account })
        response.writeHead(200, { "content-type": "application/json" })
        response.end(
          JSON.stringify({
            data: [
              {
                id: "shared",
                metadata: {
                  limit: account === "A" ? { context: 128000, output: 16000 } : { context: 1000000, output: 128000 },
                },
              },
              ...(account === "B" ? [{ id: "b-only", metadata: { limit: { context: 200000, output: 32000 } } }] : []),
            ],
          }),
        )
        return
      }
      assert.equal(request.method, "POST")
      assert.equal(request.url, "/v1/chat/completions")
      let raw = ""
      for await (const chunk of request) raw += chunk
      const body = JSON.parse(raw)
      assert.equal(body.model, "shared")
      const marker = JSON.stringify(body.messages)
        .match(/native-request-[A-Z]-[0-9]+/g)
        ?.at(-1)
      assert(marker, "A dispatched prompt must carry its native fixture marker")
      assert.equal(marker.split("-")[2], account)
      generations.push({
        path: request.url,
        account,
        model: body.model,
        marker,
        stream: body.stream,
        outputLimit: body.max_tokens ?? body.max_completion_tokens,
      })
      const frame = (delta, finish_reason) =>
        "data: " +
        JSON.stringify({
          id: "native-fixture-" + generations.length,
          object: "chat.completion.chunk",
          model: body.model,
          choices: [{ index: 0, delta, ...(finish_reason ? { finish_reason } : {}) }],
          ...(finish_reason ? { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } } : {}),
        }) +
        "\n\n"
      response.writeHead(200, { "content-type": "text/event-stream" })
      response.end(
        frame({ role: "assistant", content: "Native account " + account + " confirmed " + marker }, null) +
          frame({}, "stop") +
          "data: [DONE]\n\n",
      )
    } catch (error) {
      errors.push(error.message)
      response.writeHead(400)
      response.end("Unexpected fixture request")
    }
  })
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve))
  return { server, listings, generations, rejected, errors, baseURL: `http://127.0.0.1:${server.address().port}/v1` }
}

async function launch() {
  const started = performance.now()
  const app = await _electron.launch({
    executablePath: binary,
    args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--lang=en-US"],
    cwd: home,
    timeout: 45000,
  })
  try {
    const page = await app.firstWindow({ timeout: 35000 })
    page.setDefaultTimeout(22000)
    await expect(page.locator("html")).toHaveAttribute("data-startup-covering", "false", { timeout: 45000 })
    const identity = await app.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      pid: process.pid,
      path: process.execPath,
      version: app.getVersion(),
      userData: app.getPath("userData"),
    }))
    assert(identity.packaged && identity.userData.startsWith("/profile/"))
    assert.equal(identity.path, binary)
    assert.equal(identity.version, require("/workspace/packages/desktop/package.json").version)
    const origin = await command("service", "status")
    assert.equal(new URL(origin).hostname, "127.0.0.1")
    const password = await command("service", "get", "password")
    const authorization = "Basic " + Buffer.from("omnixa:" + password).toString("base64")
    const api = async (path, body, query = {}) => {
      const url = new URL(path, origin)
      url.searchParams.set("location[directory]", home)
      Object.entries(query).forEach(([key, value]) => url.searchParams.set(key, value))
      const response = await fetch(url, {
        method: body === undefined ? "GET" : "POST",
        headers: { authorization, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(22000),
      })
      const value = await response.text()
      assert(response.ok, `${url.pathname} ${response.status} ${value.slice(0, 700)}`)
      return value ? JSON.parse(value) : undefined
    }
    const info = await api("/api/info")
    assert.equal(info.version, identity.version)
    assert.equal((await readFile(`${cli}.version`, "utf8")).trim(), identity.version)
    const hashes = (await run("sha256sum", [cli, `/proc/${info.pid}/exe`])).stdout
      .trim()
      .split("\n")
      .map((line) => line.split(" ")[0])
    assert.equal(hashes[0], hashes[1])
    return {
      app,
      page,
      api,
      clientEnv: { ...process.env, OMNIXA_PASSWORD: password, TERM: "xterm-256color", COLORTERM: "truecolor" },
      identity: { ...identity, origin, servicePID: info.pid, cliSHA256: hashes[0] },
      launchToUncoveredMs: performance.now() - started,
    }
  } catch (error) {
    await app.close()
    throw error
  }
}

async function stop(desktop) {
  await desktop.app.close()
  await command("service", "stop")
  for (const pid of [desktop.identity.pid, desktop.identity.servicePID]) {
    await expect
      .poll(() =>
        readlink(`/proc/${pid}/exe`).catch((error) => {
          if (error.code === "ENOENT") return null
          throw error
        }),
      )
      .toBeNull()
  }
  assert.equal(await command("service", "status"), "stopped")
  return { desktopPID: desktop.identity.pid, servicePID: desktop.identity.servicePID, executablesGone: true }
}

async function providerSettings(page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const settings = page.getByTestId("settings-screen")
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  return settings
}

async function saveCustomKey(desktop, receiver, adding) {
  const { page } = desktop
  const settings = page.getByTestId("settings-screen")
  if (adding) {
    await settings.getByRole("button", { name: "Add an API key", exact: true }).click()
  }
  if (!adding) {
    await settings.getByRole("button", { name: "Add provider", exact: true }).click()
    await page.locator('[data-provider-id="_custom"]').click()
  }
  const form = page.getByRole("dialog", { name: "Custom provider", exact: true })
  await expect(form.getByLabel("API key", { exact: true })).toBeEditable()
  await expect(form.getByLabel("API key", { exact: true })).toHaveValue("")
  if (!adding) await form.getByRole("textbox", { name: "Base URL", exact: true }).fill(receiver.baseURL)
  await expect(form.getByRole("textbox", { name: "Base URL", exact: true })).toHaveValue(receiver.baseURL)
  await expect(form.getByLabel("Connection name (optional)", { exact: true })).toHaveValue(adding ? "Connection 2" : "")
  await expect(form.getByLabel("Account label (optional)", { exact: true })).toHaveCount(0)
  await form.getByLabel("API key", { exact: true }).fill(adding ? "native-fixture-b" : "native-fixture-a")
  await form.getByRole("button", { name: "Fetch models", exact: true }).click()
  await expect(form.getByText(/Model list ready/)).toBeVisible()
  const candidates = adding ? ["b-only", "shared"] : ["shared"]
  await expect(form.getByRole("checkbox")).toHaveCount(candidates.length)
  const ids = form.getByRole("textbox", { name: "ID", exact: true })
  await expect(ids).toHaveCount(0)
  for (const id of candidates) {
    const candidate = form.getByRole("checkbox", { name: new RegExp(id + "$", "i") })
    await expect(candidate).not.toBeChecked()
    await candidate.press("Space")
    await expect(candidate).toBeChecked()
  }
  await expect(ids).toHaveCount(0)
  await form
    .getByRole("button", { name: adding ? "Add 2 selected models" : "Add 1 selected model", exact: true })
    .click()
  await expect(form.getByRole("checkbox")).toHaveCount(0)
  await expect(form.getByText(adding ? "2 models added" : "1 model added", { exact: true })).toBeVisible()
  await expect(ids).toHaveCount(candidates.length)
  const selected = await ids.evaluateAll((fields) => fields.map((field) => field.value))
  assert.deepEqual([...selected].sort(), candidates)
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/provider/definition" && response.request().method() === "POST",
    ),
    form.getByRole("button", { name: "Save", exact: true }).click(),
  ])
  assert.equal(response.status(), 200)
  const saved = (await response.json()).data
  assert.equal(saved.providerID, providerID)
  assert.equal(saved.definition.status, "saved")
  assert.equal(saved.credential.status, "created")
  assert.equal(saved.catalog.status, "ready")
  await expect(form).toHaveCount(0)
  await page.screenshot({ path: `/results/account-${adding ? "b" : "a"}-saved.png`, animations: "disabled" })
  await expect(
    settings.locator(".settings-provider-name").and(settings.getByText(providerName, { exact: true })),
  ).toHaveCount(1)
  return saved.connection
}

async function openSession(desktop, sessionID, modelName = "shared") {
  const { page } = desktop
  const back = page.getByRole("button", { name: "Back to app", exact: true })
  if (await back.isVisible()) await back.click()
  await page.getByRole("button", { name: "Home", exact: true }).click()
  await page
    .getByRole("navigation", { name: "Modes", exact: true })
    .getByRole("button", { name: "Coding", exact: true })
    .click()
  await page.locator(`[data-session-id="${sessionID}"] [data-component="home-session-row"]`).click()
  await expect(page.locator('[data-component="composer-editor"][contenteditable="true"]').first()).toBeEditable()
  await expect(page.locator('[data-action="composer-model"]')).toContainText(modelName)
}

async function inspectPicker(page, hasExclusive, stage, provider = providerID, modelName = "shared") {
  await page.locator('[data-action="composer-model"]').click()
  const shared = page.locator(`[data-option-key='${JSON.stringify(["model", provider, "shared"])}']`)
  await expect(shared).toHaveCount(1)
  await expect(shared).toContainText(modelName)
  await expect(shared).not.toContainText(/Connection [12]|Preset account [AB]/)
  await expect(page.locator(`[data-option-key='${JSON.stringify(["model", provider, "b-only"])}']`)).toHaveCount(
    hasExclusive ? 1 : 0,
  )
  await page.screenshot({ path: `/results/${stage}-model-picker.png`, animations: "disabled" })
  await page.keyboard.press("Escape")
  return { sharedRows: 1, connectionSuffix: false, exclusiveRows: hasExclusive ? 1 : 0 }
}

async function send(desktop, account, ordinal, alias = customLabel(account)) {
  const { page, api } = desktop
  const marker = `native-request-${account}-${ordinal}`
  const editor = page.locator('[data-component="composer-editor"][contenteditable="true"]').first()
  await editor.fill(marker)
  const [response] = await Promise.all([
    page.waitForResponse((response) => /\/api\/session\/[^/]+\/prompt$/.test(new URL(response.url()).pathname)),
    page.locator('[data-action="composer-submit"]').click(),
  ])
  assert.equal(response.status(), 200)
  const sessionID = new URL(response.url()).pathname.split("/")[3]
  await expect(page.getByText(`Native account ${account} confirmed ${marker}`, { exact: true })).toBeVisible({
    timeout: 35000,
  })
  const messages = (await api(`/api/session/${sessionID}/message?order=asc`)).data
  const answer = messages.find(
    (message) =>
      message.type === "assistant" &&
      message.content.some((part) => part.type === "text" && part.text.includes(marker)),
  )
  assert(answer)
  assert.equal(answer.attempts.length, 1)
  assert.equal(answer.attempts[0].connectionAlias, alias)
  assert.equal(answer.attempts[0].terminal.status, "completed")
  return { sessionID, inputID: (await response.json()).data.id, answerID: answer.id, attempt: answer.attempts[0] }
}

async function inspectHistory(page, account, stage) {
  const button = page.getByRole("button", { name: /^[0-9]+ model attempts?$/ }).last()
  const message = button.locator('xpath=ancestor::*[@data-component="text-part"]')
  await message.locator('[data-slot="text-part-body"]').hover()
  await expect(message.locator('[data-slot="text-part-copy-wrapper"]')).toHaveCSS("pointer-events", "auto")
  await button.click()
  await expect(
    page.locator('[data-slot="popover-body"]').getByText(customLabel(account), { exact: true }),
  ).toBeVisible()
  await page.screenshot({ path: `/results/${stage}-history.png`, animations: "disabled" })
  await page.keyboard.press("Escape")
}

async function terminalAttempt(desktop, sessionID, account, ordinal) {
  const marker = `native-request-${account}-${ordinal}`
  await expect
    .poll(
      async () => {
        const messages = (await desktop.api(`/api/session/${sessionID}/message?order=asc`)).data
        return messages.find(
          (message) =>
            message.type === "assistant" &&
            message.content.some((part) => part.type === "text" && part.text.includes(marker)) &&
            message.attempts.at(-1)?.terminal?.status === "completed",
        )
      },
      { timeout: 35000 },
    )
    .toBeTruthy()
  const messages = (await desktop.api(`/api/session/${sessionID}/message?order=asc`)).data
  const answer = messages.find(
    (message) =>
      message.type === "assistant" &&
      message.content.some((part) => part.type === "text" && part.text.includes(marker)),
  )
  assert.equal(answer.attempts.length, 1)
  assert.equal(answer.attempts[0].connectionAlias, customLabel(account))
  assert.equal(answer.attempts[0].terminal.status, "completed")
  return { sessionID, answerID: answer.id, marker, attempt: answer.attempts[0] }
}

async function runPackagedCLI(desktop, sessionID, account, ordinal) {
  const marker = `native-request-${account}-${ordinal}`
  const execution = run(
    cli,
    ["run", "--server", desktop.identity.origin, "--session", sessionID, "--format", "json", marker],
    { cwd: home, env: desktop.clientEnv, timeout: 45000, maxBuffer: 4 * 1024 * 1024 },
  )
  execution.child.stdin.end()
  const result = await execution
  assert(!result.stdout.includes(desktop.clientEnv.OMNIXA_PASSWORD))
  assert(!result.stderr.includes(desktop.clientEnv.OMNIXA_PASSWORD))
  assert(result.stdout.includes(`Native account ${account} confirmed ${marker}`))
  await writeFile(`/results/cli-${account}-${ordinal}.jsonl`, result.stdout)
  const delivery = await terminalAttempt(desktop, sessionID, account, ordinal)
  return { ...delivery, exitCode: 0, credentialPrinted: false }
}

async function runPackagedTUI(desktop, sessionID, ordinal, previousMarker) {
  const marker = `native-request-B-${ordinal}`
  const child = spawn(
    "/usr/bin/script",
    [
      "--quiet",
      "--return",
      "--flush",
      "--echo",
      "never",
      "--command",
      `stty cols 140 rows 42; exec ${cli} --server ${desktop.identity.origin} --session ${sessionID}`,
      "/dev/null",
    ],
    { cwd: home, env: desktop.clientEnv, stdio: ["pipe", "pipe", "pipe"] },
  )
  let output = ""
  let exit
  child.stdout.on("data", (data) => (output += data.toString()))
  child.stderr.on("data", (data) => (output += data.toString()))
  const exited = new Promise((resolve, reject) => {
    child.once("error", reject)
    child.once("close", (code, signal) => {
      exit = { code, signal }
      resolve(exit)
    })
  })
  const rendered = async (text) =>
    expect
      .poll(
        () => {
          assert.equal(exit, undefined, `TUI exited before rendering ${text}`)
          return stripVTControlCharacters(output).includes(text)
        },
        { timeout: 40000 },
      )
      .toBe(true)
  try {
    await rendered("shared")
    await rendered("Native account B")
    if (previousMarker) await rendered(previousMarker)
    child.stdin.write(marker)
    await rendered(marker)
    child.stdin.write("\r")
    const delivery = await terminalAttempt(desktop, sessionID, "B", ordinal)
    await rendered(`Native account B confirmed ${marker}`)
    child.stdin.write("\x04")
    await expect.poll(() => exit, { timeout: 15000 }).toBeTruthy()
    assert.deepEqual(await exited, { code: 0, signal: null })
    assert(!output.includes(desktop.clientEnv.OMNIXA_PASSWORD))
    await writeFile(`/results/tui-B-${ordinal}.ansi`, output)
    return { ...delivery, realPTY: true, keyboardSubmitted: true, previousMarker, exitCode: 0 }
  } finally {
    if (!exit) {
      child.kill("SIGTERM")
      await exited
    }
    if (!output.includes(desktop.clientEnv.OMNIXA_PASSWORD)) await writeFile(`/results/tui-B-${ordinal}.ansi`, output)
  }
}

async function scopedCatalog(desktop, provider, connection) {
  return (
    await desktop.api("/api/model", undefined, {
      "scope[providerID]": provider,
      "scope[connection][type]": connection.type,
      "scope[connection][id]": connection.id,
    })
  ).data
}

async function editConnectionOutput(desktop, connections) {
  const beforeA = (await scopedCatalog(desktop, providerID, connections.A)).find((model) => model.id === "shared")
  const beforeB = (await scopedCatalog(desktop, providerID, connections.B)).find((model) => model.id === "shared")
  assert(beforeA && beforeB)
  const settings = await providerSettings(desktop.page)
  await settings.getByRole("button", { name: `Edit ${providerName}`, exact: true }).click()
  const form = desktop.page.getByRole("dialog", { name: "Custom provider", exact: true })
  await form.getByRole("button", { name: "Use a saved key", exact: true }).click()
  await form.getByRole("group", { name: "Choose a connection", exact: true }).getByRole("button").click()
  await desktop.page.getByRole("option", { name: "Connection 2", exact: true }).click()
  await expect(form.getByText("Saved key · Connection 2", { exact: true })).toBeVisible()
  const ids = form.getByRole("textbox", { name: "ID", exact: true })
  await expect(ids).toHaveCount(2)
  const selected = await ids.evaluateAll((fields) => fields.map((field) => field.value))
  assert.deepEqual([...selected].sort(), ["b-only", "shared"])
  const properties = form.getByRole("group", { name: "Model properties for shared", exact: true })
  const context = properties.getByRole("textbox", { name: "Context window", exact: true })
  const output = properties.getByRole("textbox", { name: "Max output tokens", exact: true })
  await expect(context).toHaveAttribute("placeholder", "1,000,000")
  await expect(output).toHaveAttribute("placeholder", "128,000")
  await output.fill("4321")
  await expect(output).toHaveValue("4321")
  const [response] = await Promise.all([
    desktop.page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/provider/definition" && response.request().method() === "POST",
    ),
    form.getByRole("button", { name: "Save", exact: true }).click(),
  ])
  assert.equal(response.status(), 200)
  const saved = (await response.json()).data
  assert.equal(saved.definition.status, "saved")
  assert.deepEqual(saved.connection, connections.B)
  await expect(form).toHaveCount(0)
  const afterA = (await scopedCatalog(desktop, providerID, connections.A)).find((model) => model.id === "shared")
  const afterB = (await scopedCatalog(desktop, providerID, connections.B)).find((model) => model.id === "shared")
  assert(afterA && afterB)
  assert.deepEqual(afterA, beforeA)
  assert.notEqual(afterB.sourceRevision, beforeB.sourceRevision)
  assert.equal(afterB.limit.output, 4321)
  const integration = (await desktop.api("/api/integration")).data.find((item) => item.id === providerID)
  assert.equal(integration.connections.find((connection) => connection.active)?.id, connections.A.id)
  await desktop.page.screenshot({ path: "/results/edited-b-configuration.png", animations: "disabled" })
  await desktop.page.getByRole("button", { name: "Back to app", exact: true }).click()
  await expect(desktop.page.locator('[data-component="composer-editor"][contenteditable="true"]').first()).toHaveText(
    "Keep draft while editing account B",
  )
  return { beforeA, beforeB, afterA, afterB, draftPreserved: true, activeAccountPreserved: true }
}

async function savePresetAccount(desktop, adding) {
  const settings = desktop.page.getByTestId("settings-screen")
  const initial = (await desktop.api("/api/integration")).data.find((integration) => integration.id === "openai")
  assert(initial)
  if (adding) {
    await settings.getByRole("button", { name: "Manage OpenAI accounts", exact: true }).click()
    await desktop.page.getByRole("menuitem", { name: "Add account", exact: true }).click()
  }
  if (!adding) {
    await settings.getByRole("button", { name: "Add provider", exact: true }).click()
    await desktop.page.locator('[data-provider-id="openai"]').click()
  }
  const form = desktop.page.getByRole("dialog", { name: "Connect OpenAI", exact: true })
  if (initial.methods.filter((method) => ["key", "oauth", "external"].includes(method.type)).length > 1)
    await form.getByRole("button", { name: /^API key/ }).click()
  const key = form.locator('[data-input="provider-api-key"]')
  await expect(key).toHaveValue("")
  await form
    .getByRole("textbox", { name: "Account label (optional)", exact: true })
    .fill(adding ? "Preset account B" : "Preset account A")
  await key.fill(adding ? "native-fixture-b" : "native-fixture-a")
  const [response] = await Promise.all([
    desktop.page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/integration/openai/connect/key" &&
        response.request().method() === "POST",
    ),
    form.getByRole("button", { name: "Continue", exact: true }).click(),
  ])
  assert.equal(response.status(), 200)
  const saved = (await response.json()).data
  assert.equal(saved.stage, "complete")
  assert.equal(saved.connection.type, "credential")
  assert.equal(typeof saved.submissionID, "string")
  await expect(form).toHaveCount(0)
  const current = (await desktop.api("/api/integration")).data.find((integration) => integration.id === "openai")
  const connection = current.connections.find((connection) => connection.id === saved.connection.id)
  assert(connection)
  assert.equal(current.connections.length, adding ? 2 : 1)
  const active = current.connections.find((connection) => connection.active)
  assert.equal(active.id, adding ? initial.connections.find((connection) => connection.active).id : connection.id)
  await desktop.page.screenshot({ path: `/results/preset-${adding ? "b" : "a"}-saved.png`, animations: "disabled" })
  return { ...saved, label: connection.label, activeID: active.id }
}

async function bindPresetSession(desktop, sessionID, label) {
  await openSession(desktop, sessionID, "Preset shared model")
  const editor = desktop.page.locator('[data-component="composer-editor"][contenteditable="true"]').first()
  await editor.fill("Keep preset draft for " + label)
  const settings = await providerSettings(desktop.page)
  const row = settings.locator(".settings-provider-row").filter({
    has: desktop.page.locator(".settings-provider-name").filter({ hasText: /^OpenAI$/ }),
  })
  await row.getByRole("button", { name: "Use for this session", exact: true }).click()
  const binding = desktop.page.getByRole("dialog", { name: "Use for this session", exact: true })
  await binding.getByRole("button", { name: /^Connection/ }).click()
  await desktop.page.getByRole("option", { name: label, exact: true }).click()
  await binding.getByRole("button", { name: "Confirm", exact: true }).click()
  await expect(binding).toHaveCount(0)
  await expect(row.getByText("Future input connection · " + label, { exact: true })).toBeVisible()
  await desktop.page.getByRole("button", { name: "Back to app", exact: true }).click()
  await expect(editor).toHaveText("Keep preset draft for " + label)
  return inspectPicker(desktop.page, false, "preset-" + label.replaceAll(" ", "-"), "openai", "Preset shared model")
}

async function main() {
  assert.equal(process.env.HOME, home)
  const isolation = { network: await readlink("/proc/self/ns/net"), pid: await readlink("/proc/self/ns/pid") }
  assert(process.env.PROVIDER_OUTER_NET && process.env.PROVIDER_OUTER_PID, "Use the isolated Desktop wrapper")
  assert.notEqual(isolation.network, process.env.PROVIDER_OUTER_NET)
  assert.notEqual(isolation.pid, process.env.PROVIDER_OUTER_PID)
  assert(
    Object.values(networkInterfaces())
      .flat()
      .every((address) => address.internal),
  )
  assert.equal(await command("service", "status"), "stopped")
  await mkdir(process.env.XDG_CONFIG_HOME + "/omnixa", { recursive: true })
  await writeFile(process.env.XDG_CONFIG_HOME + "/omnixa/omnixa.jsonc", "{}\n")
  const receiver = await modelReceiver()
  let desktop
  try {
    desktop = await launch()
    const identities = [desktop.identity]
    await providerSettings(desktop.page)
    const a = await saveCustomKey(desktop, receiver, false)
    const b = await saveCustomKey(desktop, receiver, true)
    assert(a && b && a.type === "credential" && b.type === "credential" && a.id !== b.id)
    const integration = (await desktop.api("/api/integration")).data.find((item) => item.id === providerID)
    assert(integration)
    assert.equal(integration.connections.find((connection) => connection.active)?.id, a.id)
    const catalogs = []
    for (const [account, connection] of [
      ["A", a],
      ["B", b],
    ]) {
      const models = (
        await desktop.api("/api/model", undefined, {
          "scope[providerID]": providerID,
          "scope[connection][type]": connection.type,
          "scope[connection][id]": connection.id,
        })
      ).data
      assert.deepEqual(models.map((model) => model.id).sort(), account === "A" ? ["shared"] : ["b-only", "shared"])
      catalogs.push({
        account,
        models: models.map((model) => ({
          id: model.id,
          sourceRevision: model.sourceRevision,
          variants: model.variants.map((variant) => variant.id),
        })),
      })
    }
    const sessions = []
    for (const account of ["A", "B"])
      sessions.push(
        (
          await desktop.api("/api/session", {
            title: "Native account " + account,
            mode: "coding",
            agent: "build",
            location: { directory: home },
            model: { providerID, id: "shared", connection: a },
          })
        ).data,
      )
    await openSession(desktop, sessions[0].id)
    const pickers = [await inspectPicker(desktop.page, false, "account-a")]
    const deliveries = [await send(desktop, "A", 1)]
    await inspectHistory(desktop.page, "A", "account-a")
    await openSession(desktop, sessions[1].id)
    await writeFile(
      "/results/pre-binding.json",
      JSON.stringify(
        {
          sessions: await Promise.all(
            sessions.map(async (session) => (await desktop.api(`/api/session/${session.id}`)).data),
          ),
          catalogs,
        },
        null,
        2,
      ) + "\n",
    )
    const editor = desktop.page.locator('[data-component="composer-editor"][contenteditable="true"]').first()
    await editor.fill("Keep this unsent draft")
    const settings = await providerSettings(desktop.page)
    const row = settings.locator(".settings-provider-row").filter({ hasText: providerName })
    await row.getByRole("button", { name: "Use for this session", exact: true }).click()
    const binding = desktop.page.getByRole("dialog", { name: "Use for this session", exact: true })
    await binding.getByRole("button", { name: /^Connection/ }).click()
    await desktop.page.getByRole("option", { name: "Connection 2", exact: true }).click()
    await expect(binding.getByRole("button", { name: "Confirm", exact: true })).toBeEnabled()
    await desktop.page.screenshot({ path: "/results/binding-confirmation.png", animations: "disabled" })
    await binding.getByRole("button", { name: "Cancel", exact: true }).click()
    assert.equal((await desktop.api(`/api/session/${sessions[1].id}`)).data.model.connection.id, a.id)
    await row.getByRole("button", { name: "Use for this session", exact: true }).click()
    await binding.getByRole("button", { name: /^Connection/ }).click()
    await desktop.page.getByRole("option", { name: "Connection 2", exact: true }).click()
    await binding.getByRole("button", { name: "Confirm", exact: true }).click()
    await expect(binding).toHaveCount(0)
    await expect(settings.getByText("Future input connection · Connection 2", { exact: true })).toBeVisible()
    assert.equal((await desktop.api(`/api/session/${sessions[0].id}`)).data.model.connection.id, a.id)
    assert.equal((await desktop.api(`/api/session/${sessions[1].id}`)).data.model.connection.id, b.id)
    await desktop.page.getByRole("button", { name: "Back to app", exact: true }).click()
    await expect(editor).toHaveText("Keep this unsent draft")
    pickers.push(await inspectPicker(desktop.page, true, "account-b"))
    deliveries.push(await send(desktop, "B", 1))
    await inspectHistory(desktop.page, "B", "account-b")
    await editor.fill("Retain this draft through cold restart")
    const stops = [await stop(desktop)]
    desktop = undefined
    desktop = await launch()
    identities.push(desktop.identity)
    assert.notEqual(identities[0].pid, identities[1].pid)
    assert.notEqual(identities[0].servicePID, identities[1].servicePID)
    assert.equal(identities[0].cliSHA256, identities[1].cliSHA256)
    assert.equal(identities[0].userData, identities[1].userData)
    await expect(desktop.page.locator('[data-component="composer-editor"][contenteditable="true"]').first()).toHaveText(
      "Retain this draft through cold restart",
    )
    await inspectHistory(desktop.page, "B", "restored-b")
    pickers.push(await inspectPicker(desktop.page, true, "restored-b"))
    deliveries.push(await send(desktop, "B", 2))
    await openSession(desktop, sessions[0].id)
    pickers.push(await inspectPicker(desktop.page, false, "restored-a"))
    await inspectHistory(desktop.page, "A", "restored-a")
    deliveries.push(await send(desktop, "A", 2))
    console.log("PASS original custom A/B execution and cold restart journey")
    await openSession(desktop, sessions[1].id)
    await desktop.page
      .locator('[data-component="composer-editor"][contenteditable="true"]')
      .first()
      .fill("Keep draft while editing account B")
    const configurationChanged = await editConnectionOutput(desktop, { A: a, B: b })
    pickers.push(await inspectPicker(desktop.page, true, "edited-b"))
    deliveries.push(await send(desktop, "B", 3))
    assert.equal(receiver.generations.at(-1).outputLimit, 4321)
    await openSession(desktop, sessions[0].id)
    deliveries.push(await send(desktop, "A", 3))
    assert.equal(receiver.generations.at(-1).outputLimit, receiver.generations[0].outputLimit)
    assert.equal(deliveries.at(-1).attempt.sourceRevision, deliveries[0].attempt.sourceRevision)
    console.log("PASS edited B output limit reaches its next request and preserves A")
    await providerSettings(desktop.page)
    const preset = { A: await savePresetAccount(desktop, false), B: await savePresetAccount(desktop, true) }
    assert.notEqual(preset.A.submissionID, preset.B.submissionID)
    assert.notEqual(preset.A.connection.id, preset.B.connection.id)
    assert.notEqual(preset.A.label, preset.B.label)
    stops.push(await stop(desktop))
    desktop = undefined
    // The preset authentication stays on the ordinary UI path. A non-secret test
    // definition directs its subsequent requests to the isolated localhost receiver.
    const configPath = process.env.XDG_CONFIG_HOME + "/omnixa/omnixa.jsonc"
    const config = JSON.parse(await readFile(configPath, "utf8"))
    config.providers = {
      ...config.providers,
      openai: {
        name: "OpenAI",
        settings: { baseURL: receiver.baseURL },
        discovery: { enabled: false, autoSync: false },
        models: {
          shared: {
            modelID: "shared",
            name: "Preset shared model",
            package: "@omnixa/ai/providers/openai-compatible",
            limit: { context: 128000, output: 16000 },
            variants: [],
            variantsMode: "replace",
          },
        },
      },
    }
    await writeFile(configPath, JSON.stringify(config, null, 2) + "\n")
    desktop = await launch()
    identities.push(desktop.identity)
    assert.equal(identities[0].cliSHA256, desktop.identity.cliSHA256)
    const restoredPreset = (await desktop.api("/api/integration")).data.find(
      (integration) => integration.id === "openai",
    )
    assert.equal(restoredPreset.connections.length, 2)
    assert.equal(restoredPreset.connections.find((connection) => connection.active).id, preset.A.connection.id)
    // This fixture model was added after setup, so it has no saved visibility preference.
    const modelSettings = await providerSettings(desktop.page)
    await modelSettings.getByRole("tab", { name: "Models", exact: true }).click()
    const visibility = (label) =>
      modelSettings
        .locator('[data-component="settings-row"]')
        .filter({ hasText: label })
        .getByRole("switch", { name: "Preset shared model", exact: true })
    await expect(visibility(preset.A.label)).toBeChecked({ checked: false })
    await visibility(preset.A.label).press("Space")
    await expect(visibility(preset.A.label)).toBeChecked()
    await expect(visibility(preset.B.label)).toBeChecked()
    const presetSessions = []
    for (const account of ["A", "B"])
      presetSessions.push(
        (
          await desktop.api("/api/session", {
            title: "Preset account " + account,
            mode: "coding",
            agent: "build",
            location: { directory: home },
            model: { providerID: "openai", id: "shared" },
          })
        ).data,
      )
    const presetPickers = [await bindPresetSession(desktop, presetSessions[0].id, preset.A.label)]
    const presetDeliveries = [await send(desktop, "A", 101, preset.A.label)]
    presetPickers.push(await bindPresetSession(desktop, presetSessions[1].id, preset.B.label))
    assert.equal(
      (await desktop.api(`/api/session/${presetSessions[0].id}`)).data.model.connection.id,
      preset.A.connection.id,
    )
    presetDeliveries.push(await send(desktop, "B", 101, preset.B.label))
    assert.equal(
      (await desktop.api(`/api/session/${presetSessions[1].id}`)).data.model.connection.id,
      preset.B.connection.id,
    )
    console.log("PASS preset A/B UI saves, persistent binding and independent real localhost requests")
    const terminal = {
      cli: [
        await runPackagedCLI(desktop, sessions[0].id, "A", 201),
        await runPackagedCLI(desktop, sessions[1].id, "B", 201),
      ],
      tui: [
        await runPackagedTUI(desktop, sessions[1].id, 301),
        await runPackagedTUI(desktop, sessions[1].id, 302, "native-request-B-301"),
      ],
    }
    assert.equal((await desktop.api(`/api/session/${sessions[0].id}`)).data.model.connection.id, a.id)
    assert.equal((await desktop.api(`/api/session/${sessions[1].id}`)).data.model.connection.id, b.id)
    stops.push(await stop(desktop))
    desktop = undefined
    console.log("PASS packaged CLI A/B requests and real TUI keyboard submission, exit and bound Session reopen")
    assert.deepEqual(receiver.errors, [])
    assert.deepEqual(receiver.rejected, [])
    assert.deepEqual(receiver.listings, [
      { path: "/v1/models", account: "A" },
      { path: "/v1/models", account: "B" },
    ])
    assert.deepEqual(
      receiver.generations.map((request) => [request.account, request.marker]),
      [
        ["A", "native-request-A-1"],
        ["B", "native-request-B-1"],
        ["B", "native-request-B-2"],
        ["A", "native-request-A-2"],
        ["B", "native-request-B-3"],
        ["A", "native-request-A-3"],
        ["A", "native-request-A-101"],
        ["B", "native-request-B-101"],
        ["A", "native-request-A-201"],
        ["B", "native-request-B-201"],
        ["B", "native-request-B-301"],
        ["B", "native-request-B-302"],
      ],
    )
    const receipt = {
      passed: true,
      isolation,
      identities,
      connections: { A: a, B: b },
      sessionIDs: sessions.map((session) => session.id),
      catalogs,
      pickers,
      deliveries,
      configurationChanged,
      terminal,
      preset: {
        accounts: preset,
        sessionIDs: presetSessions.map((session) => session.id),
        pickers: presetPickers,
        deliveries: presetDeliveries,
        transport: "built-in OpenAI authentication with a localhost test-model definition",
      },
      listings: receiver.listings,
      generations: receiver.generations,
      rejected: receiver.rejected,
      stops,
    }
    await writeFile("/results/receipt.json", JSON.stringify(receipt, null, 2) + "\n")
    console.log("PASS packaged connections, edits, A/B requests, picker, history, restart, CLI and keyboard TUI")
  } catch (error) {
    if (desktop) {
      await desktop.page.screenshot({ path: "/results/failure.png", animations: "disabled" }).catch(() => {})
      console.error(
        "Window",
        (
          await desktop.page
            .locator("body")
            .innerText({ timeout: 1500 })
            .catch(() => "unavailable")
        ).slice(0, 6500),
      )
    }
    await writeFile(
      "/results/failure.json",
      JSON.stringify(
        {
          error: error.message,
          listings: receiver.listings,
          generations: receiver.generations,
          rejected: receiver.rejected,
          upstreamErrors: receiver.errors,
        },
        null,
        2,
      ) + "\n",
    )
    throw error
  } finally {
    if (desktop) await desktop.app.close()
    receiver.server.closeAllConnections()
    await new Promise((resolve) => receiver.server.close(resolve))
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
