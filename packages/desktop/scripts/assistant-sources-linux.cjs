const assert = require("node:assert/strict")
const { execFile } = require("node:child_process")
const { promisify } = require("node:util")
const { mkdir, writeFile, readFile, readlink } = require("node:fs/promises")
const { createServer } = require("node:http")
const { createRequire } = require("node:module")
const { networkInterfaces } = require("node:os")

// The wrapper mounts exactly the installed workspace test dependencies, not the source tree.
const { _electron, expect } = createRequire("/workspace/packages/app/package.json")("@playwright/test")
const run = promisify(execFile)
const binary = "/candidate/ai.omnixa.desktop.dev"
const cli = "/candidate/resources/omnixa-cli"
const home = "/profile/home"
const question = "Quote the entrance instructions and the Saturday line from the visitor script."
const title = "Native visitor question"
const draftText = "Unsent: check the visiting hours."
const original = "The trustees voted to waive the public admission fee on Saturday."
const quote = "Speaker B: Saturday admission is free."
const entrance = "Use the east entrance."
const command = async (...args) => (await run(cli, args, { cwd: home, timeout: 18000 })).stdout.trim()

async function modelReceiver() {
  const calls = []
  const notes = []
  const errors = []
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.method, "POST")
      assert.equal(req.url, "/v1/chat/completions")
      let raw = ""
      for await (const chunk of req) raw += chunk
      const messages = JSON.parse(raw).messages
      const system = messages.find((m) => m.role === "system")?.content
      const studio = typeof system === "string" && system.includes("Write a spoken audio overview script")
      const tools = messages.filter((m) => m.role === "tool")
      const reading = !studio && !tools.length
      const phase = studio ? "studio" : reading ? "read" : "answer"
      calls.push(phase)
      assert(calls.length <= 3, `Unexpected extra model request: ${phase}`)
      if (studio) assert(raw.includes(original))
      if (!studio) {
        assert(raw.includes(question))
        assert(!raw.includes(original))
        assert.equal(notes.length, 2)
      }
      const text = studio
        ? JSON.stringify([
            { speaker: "A", text: "Doors open at ten.", passage: 1 },
            { speaker: "B", text: "Saturday admission is free.", passage: 2 },
          ])
        : undefined
      if (phase === "answer")
        assert.deepEqual(
          tools.map((m) => [m.tool_call_id, m.content]),
          [
            ["desk-read", quote],
            ["entrance-read", entrance],
          ],
        )
      const delta = reading
        ? {
            role: "assistant",
            tool_calls: notes.map((n, index) => ({
              index,
              id: n.call,
              type: "function",
              function: { name: "kb_read", arguments: JSON.stringify({ id: n.id, line: 3 }) },
            })),
          }
        : { role: "assistant", content: text ?? `For visitors: “${tools[1].content}” Then: “${tools[0].content}”` }
      const frame = (delta, finish_reason) =>
        `data: ${JSON.stringify({ id: "local-fixture", model: "local", choices: [{ index: 0, delta, finish_reason }] })}\n\n`
      res.writeHead(200, { "content-type": "text/event-stream" })
      res.end(frame(delta, null) + frame({}, reading ? "tool_calls" : "stop") + "data: [DONE]\n\n")
    } catch (error) {
      errors.push(error.message)
      console.error("Receiver:", error.message)
      res.writeHead(400)
      res.end("Unexpected fixture request")
    }
  })
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve))
  return { server, calls, notes, errors, baseURL: `http://127.0.0.1:${server.address().port}/v1` }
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
    const materialPaths = []
    let requests = 0
    app.context().on("request", (request) => {
      if (/^https?:/.test(request.url())) requests++
      const path = new URL(request.url()).pathname
      if (/^\/(notebook|kb|memory|delivery|schedule)(?:\/|$)/.test(path) || path.endsWith("/answer-source"))
        materialPaths.push(path)
    })
    const page = await app.firstWindow({ timeout: 35000 })
    page.setDefaultTimeout(18000)
    await expect(page.locator("html")).toHaveAttribute("data-startup-covering", "false", { timeout: 45000 })
    const launchToUncoveredMs = performance.now() - started
    const main = await app.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      pid: process.pid,
      path: process.execPath,
      version: app.getVersion(),
      userData: app.getPath("userData"),
    }))
    assert(main.packaged && main.userData.startsWith("/profile/"))
    assert.equal(main.path, binary)
    const url = await command("service", "status")
    assert.equal(new URL(url).hostname, "127.0.0.1")
    const auth = `Basic ${Buffer.from("omnixa:" + (await command("service", "get", "password"))).toString("base64")}`
    const api = async (path, body) => {
      const address = new URL(path, url)
      address.searchParams.set(path.startsWith("/api/") ? "location[directory]" : "directory", home)
      const response = await fetch(address, {
        method: body === undefined ? "GET" : "POST",
        headers: { authorization: auth, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(18000),
      })
      const value = await response.text()
      if (!response.ok) throw new Error(`${address.pathname} ${response.status} ${value.slice(0, 550)}`)
      return value ? JSON.parse(value) : undefined
    }
    const info = await api("/api/info")
    assert.equal(info.version, main.version)
    assert.equal((await readFile(`${cli}.version`, "utf8")).trim(), main.version)
    const hashes = (await run("sha256sum", [cli, `/proc/${info.pid}/exe`])).stdout
      .trim()
      .split("\n")
      .map((l) => l.split(" ")[0])
    assert.equal(hashes[0], hashes[1])
    console.log("packaged launch", main.pid, "sidecar", info.pid, main.version)
    return {
      app,
      page,
      api,
      materialPaths,
      requests: () => requests,
      launchToUncoveredMs,
      identity: { ...main, origin: new URL(url).origin, servicePID: info.pid, cliSHA256: hashes[0] },
    }
  } catch (error) {
    await app.close()
    throw error
  }
}

async function seed(api, receiver) {
  const book = await api("/notebook", { title: "Visitor evidence" })
  const base = `/notebook/${book.id}`
  const source = await api(base + "/sources", { title: "Trustee minutes", content: `Opens at ten.\n\n${original}` })
  const job = await api(base + "/studio", {
    intentID: "native-script",
    format: "audio_script",
    prompt: "Visitor guide",
    segmentIDs: source.version.segments.map((s) => s.id),
  })
  await expect.poll(async () => (await api(`${base}/runs/${job.id}`)).status, { timeout: 30000 }).toBe("completed")
  const artifact = await api(`${base}/runs/${job.id}/save`, { title: "Visitor script" })
  const copy = { sourceKind: "artifact", sourceID: artifact.id, title: "Desk guide", scope: "global" }
  const preview = await api(`${base}/promote/preview`, copy)
  const promoted = await api(`${base}/promote`, {
    ...copy,
    intentID: "native-promotion",
    expectedRevision: preview.revision,
  })
  const independent = await api("/kb", {
    title: "Entrance instructions",
    content: `Visitor access\n\n${entrance}`,
    scope: "global",
  })
  receiver.notes.push({ call: "desk-read", id: promoted.kbNoteID }, { call: "entrance-read", id: independent.id })
  const session = (
    await api("/api/session", {
      title,
      mode: "assistant",
      model: { providerID: "desk", id: "local" },
      location: { directory: home },
      permissions: [{ action: "kb_read", resource: "*", effect: "allow" }],
    })
  ).data
  const input = (await api(`/api/session/${session.id}/prompt`, { text: question })).data
  const messages = async () => (await api(`/api/session/${session.id}/message?order=asc`)).data
  const answer = (m) =>
    m.type === "assistant" &&
    m.content.some((c) => c.type === "text" && c.text === `For visitors: “${entrance}” Then: “${quote}”`)
  await expect.poll(async () => (await messages()).some(answer), { timeout: 35000 }).toBe(true)
  const history = await messages()
  assert(!JSON.stringify(history).includes(original))
  const read = history.find(
    (m) =>
      m.type === "assistant" &&
      m.content.filter((c) => c.type === "tool" && c.name === "kb_read" && c.state.status === "completed").length === 2,
  )
  assert(read)
  return {
    base,
    promotedID: promoted.kbNoteID,
    sourceID: source.source.id,
    independentID: independent.id,
    answerID: history.find(answer).id,
    readID: read.id,
    inputID: input.id,
    sessionID: session.id,
  }
}

// Read through the shipped response action. Check both the native UI and the authenticated response it requested.
async function readSources(desktop, fixture, stage) {
  const page = desktop.page
  const trigger = page.getByRole("button", { name: "View sources", exact: true })
  const pane = page.getByRole("region", { name: "Answer sources" })
  const button = (name) => pane.getByRole("button", { name, exact: true })
  const draft = page.locator('[data-component="composer-editor"][contenteditable="true"]').first()
  const views = []
  const passages = []
  const open = async (name, call, kind, expected) => {
    const start = performance.now()
    const requestCount = desktop.materialPaths.length
    const [response] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/answer-source")),
      button(name).press("Enter"),
    ])
    const url = new URL(response.url())
    assert.equal(url.origin, desktop.identity.origin)
    assert.equal(url.pathname, `/api/session/${fixture.sessionID}/message/${fixture.answerID}/answer-source`)
    const query = url.searchParams
    const owner = {
      callID: query.get("callID"),
      kind: query.get("kind") ?? "list",
      contentIndex: query.get("contentIndex"),
      userMessageID: query.get("userMessageID"),
      readMessageID: query.get("readMessageID"),
    }
    assert.deepEqual(owner, {
      callID: call,
      kind,
      contentIndex: "0",
      userMessageID: fixture.inputID,
      readMessageID: fixture.readID,
    })
    assert(!query.has("quote") && !query.has("noteID"))
    const data = await response.json()
    assert.deepEqual(data, expected)
    const cache = response.headers()["cache-control"]
    assert.equal(response.status(), 200)
    assert.equal(cache, "no-store")
    if (expected.status === "available") {
      await expect(pane.locator("p")).toHaveText(expected.text)
      passages.push({
        kind,
        clickToTextMs: performance.now() - start,
        materialRequests: desktop.materialPaths.length - requestCount,
      })
    }
    views.push({ path: url.pathname, owner, status: response.status(), cache, data })
  }
  await expect(trigger).toBeVisible({ timeout: 30000 })
  if (stage === "initial") await draft.fill(draftText)
  await expect(draft).toHaveText(draftText)
  const chooserStart = performance.now()
  await trigger.press("Enter")
  await expect(pane.getByRole("list").getByRole("button")).toHaveText([entrance, quote])
  const chooserMs = performance.now() - chooserStart
  const answerRequests = () => desktop.materialPaths.filter((path) => path.endsWith("/answer-source")).length
  const beforePicking = answerRequests()
  assert.equal(beforePicking, 0)
  const promoted = { status: "listed", kinds: ["kb", "notebook"] }
  await open(quote, "desk-read", "list", promoted)
  const deleted = stage === "reopened-deleted"
  await open(
    "Notebook passage",
    "desk-read",
    "notebook",
    deleted ? { status: "deleted" } : { status: "available", title: "Trustee minutes", line: 2, text: original },
  )
  if (deleted) await expect(pane.getByRole("status")).toHaveText("Source deleted")
  else {
    await expect(pane.locator("[data-source-position]")).toHaveText("Trustee minutes · Paragraph 2")
    await expect(pane.locator("p")).toHaveText(original)
  }
  await page.screenshot({ path: `/results/${stage}-notebook.png`, animations: "disabled" })
  await open("Back to sources", "desk-read", "list", promoted)
  await open("Knowledge passage", "desk-read", "kb", { status: "available", title: "Desk guide", line: 3, text: quote })
  await expect(pane.locator("[data-source-position]")).toHaveText("Desk guide · Line 3")
  await expect(pane.locator("p")).toHaveText(quote)
  await open(entrance, "entrance-read", "list", { status: "listed", kinds: ["kb"] })
  await expect(button("Knowledge passage")).toBeVisible()
  await expect(button("Notebook passage")).toHaveCount(0)
  const kbTitle = deleted ? "Current entrance" : "Entrance instructions"
  await open("Knowledge passage", "entrance-read", "kb", {
    status: "available",
    title: kbTitle,
    line: 3,
    text: entrance,
  })
  await expect(pane.locator("[data-source-position]")).toHaveText(`${kbTitle} · Line 3`)
  await expect(pane.locator("p")).toHaveText(entrance)
  assert(await pane.evaluate((e) => e.scrollWidth <= e.clientWidth))
  await page.screenshot({ path: `/results/${stage}-knowledge.png`, animations: "disabled" })
  await button("Close sources").press("Escape")
  await expect(trigger).toBeFocused()
  await expect(draft).toHaveText(draftText)
  assert.equal(answerRequests(), views.length)
  return {
    stage,
    timing: { launchToUncoveredMs: desktop.launchToUncoveredMs, chooserMs, passages },
    identity: desktop.identity,
    windowWidth: await page.evaluate(() => innerWidth),
    draft: await draft.innerText(),
    beforePicking,
    views,
  }
}

async function stop(desktop) {
  await desktop.app.close()
  await command("service", "stop")
  // Registration can disappear before a process exits. Check both original executables, before the next launch.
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
  const status = await command("service", "status")
  assert.equal(status, "stopped")
  return { desktopPID: desktop.identity.pid, servicePID: desktop.identity.servicePID, executablesGone: true, status }
}

async function main() {
  assert.equal(process.env.HOME, home)
  const isolation = { network: await readlink("/proc/self/ns/net"), pid: await readlink("/proc/self/ns/pid") }
  assert(process.env.PA6_OUTER_NET && process.env.PA6_OUTER_PID, "Use the isolated Desktop test wrapper")
  assert.notEqual(isolation.network, process.env.PA6_OUTER_NET)
  assert.notEqual(isolation.pid, process.env.PA6_OUTER_PID)
  assert(
    Object.values(networkInterfaces())
      .flat()
      .every((address) => address.internal),
  )
  assert.equal(await command("service", "status"), "stopped")
  const receiver = await modelReceiver()
  let desktop
  try {
    const configDir = process.env.XDG_CONFIG_HOME + "/omnixa"
    await mkdir(configDir, { recursive: true })
    await writeFile(
      configDir + "/omnixa.jsonc",
      JSON.stringify({
        model: "desk/local",
        providers: {
          desk: {
            package: "@omnixa/ai/providers/openai-compatible",
            settings: { baseURL: receiver.baseURL },
            models: {
              local: {
                modelID: "local",
                capabilities: { tools: true, input: ["text"], output: ["text"] },
                limit: { context: 200000, output: 32000 },
              },
            },
          },
        },
      }),
    )
    desktop = await launch()
    const page = desktop.page
    await expect(page.getByText("Draft location", { exact: true })).toBeVisible({ timeout: 25000 })
    const homeStart = performance.now()
    const homeRequests = desktop.requests()
    await page.getByRole("button", { name: "Home", exact: true }).press("Enter")
    const modes = page.getByRole("navigation", { name: "Modes", exact: true })
    await modes.getByRole("button", { name: "Chat", exact: true }).press("Enter")
    await expect(page.locator('[data-component="home-workspace-grid"][data-mode="chat"]')).toBeVisible()
    const homeTiming = {
      navigateToChatMs: performance.now() - homeStart,
      observedRequests: desktop.requests() - homeRequests,
      materialRequests: desktop.materialPaths.length,
    }
    const fixture = await seed(desktop.api, receiver)
    const callsAtAnswer = receiver.calls.length
    const chatMaterialPaths = [...desktop.materialPaths]
    assert.deepEqual(chatMaterialPaths, [])
    console.log("native facts created", fixture.sessionID, fixture.answerID)
    await modes.getByRole("button", { name: "Assistant", exact: true }).press("Enter")
    await page.locator(`[data-session-id="${fixture.sessionID}"] [data-component="home-session-row"]`).click()
    const stages = [await readSources(desktop, fixture, "initial")]
    const stopped = []
    const replacements = {}
    for (const stage of ["reopened-live", "reopened-deleted"]) {
      if (stage === "reopened-deleted") {
        await desktop.api(`/kb/${fixture.independentID}`, { title: "Current entrance" })
        const kb = await desktop.api("/kb", {
          scope: "global",
          title: "Entrance instructions",
          content: "Wrong replacement",
        })
        await desktop.api(`${fixture.base}/sources/${fixture.sourceID}/remove`, {})
        const minutes = await desktop.api(`${fixture.base}/sources`, {
          title: "Trustee minutes",
          content: "Wrong replacement minutes.",
        })
        assert.notEqual(kb.id, fixture.independentID)
        assert.notEqual(minutes.source.id, fixture.sourceID)
        Object.assign(replacements, { kb: kb.id, notebookSource: minutes.source.id })
      }
      stopped.push(await stop(desktop))
      desktop = undefined
      desktop = await launch()
      for (const previous of stages) {
        assert.notEqual(previous.identity.pid, desktop.identity.pid)
        assert.notEqual(previous.identity.servicePID, desktop.identity.servicePID)
        assert.equal(previous.identity.cliSHA256, desktop.identity.cliSHA256)
        assert.equal(previous.identity.userData, desktop.identity.userData)
      }
      await desktop.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.isVisible())
          .setContentSize(700, 800),
      )
      await expect.poll(() => desktop.page.evaluate(() => innerWidth)).toBe(700)
      // Do not navigate: these clicks must start on the real restored session and its unsent draft.
      stages.push(await readSources(desktop, fixture, stage))
    }
    stopped.push(await stop(desktop))
    desktop = undefined
    assert.deepEqual(receiver.errors, [])
    assert.deepEqual(receiver.calls, ["studio", "read", "answer"])
    const modelCallsAfterAnswer = receiver.calls.length - callsAtAnswer
    assert.equal(modelCallsAfterAnswer, 0)
    const receipt = {
      passed: true,
      homeTiming,
      isolation,
      ids: fixture,
      replacements,
      chatMaterialPaths,
      stages,
      serviceStatusAfterExit: stopped,
      modelCalls: receiver.calls,
      modelCallsAfterAnswer,
    }
    await writeFile("/results/receipt.json", JSON.stringify(receipt, null, 2) + "\n")
    console.log("PASS packaged mixed citations: two cold restarts, live and deleted notebook, retained KB and draft")
  } catch (error) {
    if (desktop)
      console.error(
        "Window:",
        (
          await desktop.page
            .locator("body")
            .innerText({ timeout: 1500 })
            .catch(() => "unavailable")
        ).slice(0, 1800),
      )
    console.error("Model phases:", receiver.calls)
    throw error
  } finally {
    if (desktop) await desktop.app.close()
    receiver.server.closeAllConnections()
    await new Promise((resolve) => receiver.server.close(resolve))
  }
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
