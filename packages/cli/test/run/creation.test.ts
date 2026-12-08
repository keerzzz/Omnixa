import { expect, test } from "bun:test"
import type { CompositionPlan, CustomProfileInfo, SessionInfo, SessionMessageInfo } from "@omnixa/client/promise"
import { PromptInput } from "@omnixa/schema/prompt-input"
import { SessionMessage } from "@omnixa/schema/session-message"
import { Schema } from "effect"
import path from "node:path"
import { OMNIXA_VERSION } from "../../src/version"
import { isolatedEnv } from "../fixture/environment"
import { tmpdir } from "../fixture/tmpdir"

const directory = path.resolve(import.meta.dir, "../..")
const promptText = "Complete the controlled task"
const revision = "a".repeat(64)
const digest = "b".repeat(64)
const profile: CustomProfileInfo = {
  kind: "custom-profile",
  name: "Closure",
  description: "Controlled CLI adoption",
  relativePath: "closure.yaml",
  revision,
  profile: {
    kind: "custom-profile",
    name: "Closure",
    description: "Controlled CLI adoption",
    root: { source: "builtin", id: "meta", revision },
    agents: [],
    bindings: {},
    requestedCapabilities: [],
    presentation: "native",
  },
}

async function fixture(
  options: {
    changed?: boolean
    invalidAgent?: boolean
    password?: string
    requests?: boolean
    dropPromptAck?: boolean
    rejectPrompt?: boolean
  } = {},
) {
  const calls: {
    method: string
    path: string
    query: Record<string, string>
    body?: Record<string, unknown>
    capability: string | null
    auth: string | null
  }[] = []
  const session: SessionInfo = {
    id: "ses_cli_adopted",
    projectID: "proj_cli",
    title: "CLI adopted root",
    location: { directory },
    mode: "custom",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
  }
  const plan: CompositionPlan = {
    version: 2,
    digest,
    valid: true,
    input: { source: "profile", profilePath: profile.relativePath, profileRevision: revision },
    instructions: [],
    skills: [],
    capabilities: [],
    diagnostics: [],
    adoption: { token: "controlled-adoption-token" },
  }
  let prompt: { id: string; text: string } | undefined
  const admissions = new Set<string>()
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined
  const settled = new Set<string>()
  const emit = (type: string, data: unknown) =>
    stream?.enqueue(
      new TextEncoder().encode(
        `data: ${JSON.stringify({ id: `evt_${type}`, created: 1, type, data, ...(type.startsWith("session.") ? { durable: { aggregateID: session.id, seq: type === "session.inbox.delivered" ? 1 : 2, version: 1 } } : {}) })}\n\n`,
      ),
    )
  const server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url)
      const body = request.headers.get("content-type")?.includes("application/json")
        ? Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(await request.json())
        : undefined
      calls.push({
        method: request.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        body,
        capability: request.headers.get("x-omnixa-capabilities"),
        auth: request.headers.get("authorization"),
      })
      if (options.password && request.headers.get("authorization") !== `Basic ${btoa(`omnixa:${options.password}`)}`)
        return new Response(null, { status: 401 })
      if (url.pathname === "/api/info") return Response.json({ version: OMNIXA_VERSION, pid: process.pid, urls: [] })
      if (url.pathname === "/api/location")
        return Response.json({ directory, project: { id: "proj_cli", directory, canonical: directory } })
      if (url.pathname === "/custom-profile/content") {
        expect(url.searchParams.get("directory")).toBe(directory)
        expect(url.searchParams.get("path")).toBe(profile.relativePath)
        return Response.json(profile)
      }
      if (url.pathname === "/agent-asset/content")
        return Response.json({
          kind: "agent",
          name: "closure-agent",
          description: "Controlled agent",
          relativePath: "closure-agent.md",
          revision,
          config: "mode: primary",
          source: "Be precise.",
          handoffs: [],
        })
      if (url.pathname === "/custom-composition/plan") return Response.json(plan)
      if (url.pathname === "/api/session/plan-agent")
        return Response.json({
          data: options.invalidAgent
            ? {
                ...plan,
                valid: false,
                diagnostics: [{ code: "root-agent-subagent", message: "Agent is subagent-only", severity: "error" }],
              }
            : plan,
        })
      if (url.pathname === "/custom-composition/adopt") {
        if (options.changed)
          return Response.json(
            { _tag: "CompositionConflictError", message: "Profile revision changed" },
            { status: 409 },
          )
        return Response.json({ session, snapshot: { version: 2, digest, createdAt: 1, data: {} } })
      }
      if (url.pathname === "/api/session" && request.method === "POST")
        return Response.json({
          data: { ...session, mode: "coding", agent: body?.agentAdoption ? "closure-agent" : "build" },
        })
      if (url.pathname === `/api/session/${session.id}`)
        return Response.json({ data: { ...session, mode: "coding", agent: "closure-agent" } })
      if (url.pathname === "/api/session/ses_cli_child")
        return Response.json({ data: { ...session, id: "ses_cli_child", parentID: session.id } })
      if (url.pathname === "/api/session/ses_unrelated")
        return Response.json({ data: { ...session, id: "ses_unrelated" } })
      if (url.pathname === "/api/event")
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              stream = controller
              emit("server.connected", {})
            },
            cancel() {
              stream = undefined
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        )
      if (url.pathname.endsWith("/prompt")) {
        if (options.rejectPrompt) return Response.json({ message: "Controlled unavailable admission" }, { status: 503 })
        prompt = Schema.decodeUnknownSync(Schema.Struct({ id: SessionMessage.ID, ...PromptInput.Prompt.fields }))(body)
        const duplicate = admissions.has(prompt.id)
        admissions.add(prompt.id)
        if (!duplicate) emit("session.inbox.delivered", { sessionID: session.id, inboxID: prompt.id })
        if (!duplicate && !options.requests) emit("session.execution.succeeded", { sessionID: session.id })
        if (!duplicate && options.requests) {
          emit("permission.asked", {
            id: "perm_cli_child",
            sessionID: "ses_cli_child",
            action: "edit",
            resources: ["/fixture/output.md"],
            save: [],
          })
          emit("form.created", {
            form: {
              id: "frm_cli_child",
              sessionID: "ses_cli_child",
              title: "Question",
              fields: [{ key: "answer", type: "string", title: "Answer" }],
              metadata: { kind: "question" },
            },
          })
          emit("permission.asked", {
            id: "perm_unrelated",
            sessionID: "ses_unrelated",
            action: "edit",
            resources: ["/other.md"],
            save: [],
          })
        }
        if (!duplicate && options.dropPromptAck && admissions.size === 1)
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("{"))
                controller.close()
              },
            }),
            { headers: { "content-type": "application/json", "content-length": "100", connection: "close" } },
          )
        return Response.json({ data: { id: prompt.id } })
      }
      if (
        url.pathname.endsWith("/perm_cli_child/reply") ||
        (request.method === "DELETE" && url.pathname.endsWith("/form/frm_cli_child"))
      ) {
        settled.add(url.pathname)
        if (settled.size === 2) emit("session.execution.succeeded", { sessionID: session.id })
        return new Response(null, { status: 204 })
      }
      if (url.pathname.endsWith("/wait")) return new Response(null, { status: 204 })
      if (url.pathname.endsWith("/permission") || url.pathname.endsWith("/form")) return Response.json({ data: [] })
      if (url.pathname.endsWith("/message")) {
        const messages: SessionMessageInfo[] = [
          {
            type: "assistant",
            id: "msg_cli_response",
            agent: "build",
            model: { providerID: "fixture", id: "model" },
            finish: "stop",
            time: { created: 2, completed: 3 },
            content: [{ type: "text", text: "CLI closure completed" }],
          },
          { type: "user", id: prompt?.id ?? "missing", text: prompt?.text ?? "", time: { created: 1 } },
        ]
        return Response.json({ data: messages, cursor: {} })
      }
      return new Response(null, { status: 204 })
    },
  })
  return { server, calls, session, admissions }
}

async function run(server: string, args: string[], home: string, password?: string) {
  const child = Bun.spawn(
    [
      process.execPath,
      "run",
      "src/index.ts",
      "run",
      "--server",
      server,
      "--format",
      "json",
      ...args,
      ...promptText.split(" "),
    ],
    {
      cwd: directory,
      env: isolatedEnv(home, { OMNIXA_PASSWORD: password, PWD: directory }),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  child.stdin.end()
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}

test("real run handler reads, plans and adopts an exact Profile without an explicit model", async () => {
  await using home = await tmpdir()
  const setup = await fixture({ password: "fixture-secret" })
  try {
    const result = await run(
      setup.server.url.toString(),
      ["--profile", profile.relativePath],
      home.path,
      "fixture-secret",
    )
    expect(result.exitCode, result.stdout + result.stderr).toBe(0)
    expect(result.stdout).toContain("CLI closure completed")
    expect(result.stdout).toContain(setup.session.id)
    const plan = setup.calls.find((call) => call.path === "/custom-composition/plan")
    expect(plan?.body).toEqual({ source: "profile", profilePath: profile.relativePath, profileRevision: revision })
    const adopted = setup.calls.find((call) => call.path === "/custom-composition/adopt")
    expect(adopted?.body).toMatchObject({
      composition: plan?.body,
      expectedPlanDigest: digest,
      adoption: { token: "controlled-adoption-token" },
    })
    expect(setup.calls.some((call) => call.path === "/api/session" && call.method === "POST")).toBe(false)
    expect(
      setup.calls
        .filter((call) => call.path !== "/api/info")
        .every((call) => call.capability === "product-mode-custom-v1"),
    ).toBe(true)
    expect(setup.calls.every((call) => call.auth === `Basic ${btoa("omnixa:fixture-secret")}`)).toBe(true)
  } finally {
    await setup.server.stop(true)
  }
})

test("real run handler adopts the exact saved Agent through Coding plan and create", async () => {
  await using home = await tmpdir()
  const setup = await fixture()
  try {
    const result = await run(setup.server.url.toString(), ["--adopt-agent", "closure-agent.md"], home.path)
    expect(result.exitCode, result.stdout + result.stderr).toBe(0)
    const root = { kind: "agent", source: "asset", id: "closure-agent", relativePath: "closure-agent.md", revision }
    expect(setup.calls.find((call) => call.path === "/api/session/plan-agent")?.body).toEqual({
      location: { directory },
      root,
    })
    expect(setup.calls.find((call) => call.path === "/api/session" && call.method === "POST")?.body).toMatchObject({
      mode: "coding",
      location: { directory },
      agentAdoption: { root, expectedPlanDigest: digest, adoption: { token: "controlled-adoption-token" } },
    })
    expect(result.stdout).toContain("CLI closure completed")
    expect(setup.calls.some((call) => call.path.endsWith("/agent"))).toBe(false)
  } finally {
    await setup.server.stop(true)
  }
})

test("resuming an adopted Coding Agent preserves its frozen selection", async () => {
  await using home = await tmpdir()
  const setup = await fixture()
  try {
    const created = await run(setup.server.url.toString(), ["--adopt-agent", "closure-agent.md"], home.path)
    expect(created.exitCode, created.stdout + created.stderr).toBe(0)
    const resumed = await run(setup.server.url.toString(), ["--session", setup.session.id], home.path)
    expect(resumed.exitCode, resumed.stdout + resumed.stderr).toBe(0)
    expect(setup.calls.filter((call) => call.path === "/api/session" && call.method === "POST")).toHaveLength(1)
    expect(setup.calls.filter((call) => call.path === "/api/session/plan-agent")).toHaveLength(1)
    expect(setup.calls.filter((call) => call.path.endsWith("/prompt"))).toHaveLength(2)
    expect(setup.calls.some((call) => call.path.endsWith("/agent"))).toBe(false)
  } finally {
    await setup.server.stop(true)
  }
})

test("real Profile run retries a lost prompt acknowledgement with the same input identity", async () => {
  await using home = await tmpdir()
  const setup = await fixture({ dropPromptAck: true })
  try {
    const result = await run(setup.server.url.toString(), ["--profile", profile.relativePath], home.path)
    expect(result.exitCode, result.stdout + result.stderr).toBe(0)
    const prompts = setup.calls.filter((call) => call.path.endsWith("/prompt"))
    expect(prompts).toHaveLength(2)
    expect(prompts[1]?.body).toEqual(prompts[0]?.body)
    expect(setup.admissions.size).toBe(1)
    expect(result.stdout).toContain("CLI closure completed")
    expect(setup.calls.filter((call) => call.path === "/custom-composition/adopt")).toHaveLength(1)
  } finally {
    await setup.server.stop(true)
  }
})

test("real Coding run retries a lost prompt ACK with the same input and external execution source", async () => {
  await using home = await tmpdir()
  const setup = await fixture({ dropPromptAck: true })
  try {
    const result = await run(
      setup.server.url.toString(),
      ["--source", "claude-code", "--external-model", "claude-sonnet-4-6", "--instance", "native-default"],
      home.path,
    )
    expect(result.exitCode, result.stdout + result.stderr).toBe(0)
    const prompts = setup.calls.filter(
      (call) => call.method === "POST" && call.path === `/api/session/${setup.session.id}/prompt`,
    )
    expect(prompts).toHaveLength(2)
    expect(Schema.is(SessionMessage.ID)(prompts[0]?.body?.id)).toBe(true)
    expect(prompts[0]?.body?.text).toBe(promptText)
    expect(prompts[0]?.body?.executionSource).toEqual({
      source: "claude-code",
      model: "claude-sonnet-4-6",
      connection: { mode: "native_default", instanceID: "native-default" },
    })
    expect(prompts[1]?.body).toEqual(prompts[0]?.body)
    expect(setup.admissions.size).toBe(1)
    expect(result.stdout).toContain("CLI closure completed")
  } finally {
    await setup.server.stop(true)
  }
})

test("real run forwards the resolved Agent to prompt execution", async () => {
  await using home = await tmpdir()
  const setup = await fixture()
  try {
    const result = await run(setup.server.url.toString(), ["--agent", "build"], home.path)
    expect(result.exitCode, result.stdout + result.stderr).toBe(0)
    expect(setup.calls.find((call) => call.path.endsWith("/agent"))?.body).toEqual({ agent: "build" })
    expect(result.stdout).toContain("CLI closure completed")
  } finally {
    await setup.server.stop(true)
  }
})

test("real Profile run does not replay a rejected prompt response", async () => {
  await using home = await tmpdir()
  const setup = await fixture({ rejectPrompt: true })
  try {
    const result = await run(setup.server.url.toString(), ["--profile", profile.relativePath], home.path)
    expect(result.exitCode).toBe(1)
    expect(setup.calls.filter((call) => call.path.endsWith("/prompt"))).toHaveLength(1)
    expect(setup.admissions.size).toBe(0)
  } finally {
    await setup.server.stop(true)
  }
})

test.each([false, true])(
  "Custom CLI auto=%s handles owned permission and cancels questions with feedback",
  async (auto) => {
    await using home = await tmpdir()
    const setup = await fixture({ requests: true })
    try {
      const result = await run(
        setup.server.url.toString(),
        ["--profile", profile.relativePath, ...(auto ? ["--auto"] : [])],
        home.path,
      )
      expect(result.exitCode, result.stdout + result.stderr).toBe(0)
      expect(setup.calls.find((call) => call.path.endsWith("/perm_cli_child/reply"))?.body).toMatchObject({
        decision: auto ? "once" : "reject",
      })
      if (!auto)
        expect(setup.calls.find((call) => call.path.endsWith("/perm_cli_child/reply"))?.body?.message).toContain(
          "Continue without this action",
        )
      expect(
        setup.calls.find((call) => call.method === "DELETE" && call.path.endsWith("/form/frm_cli_child"))?.query
          .message,
      ).toContain("Continue without an answer")
      expect(setup.calls.some((call) => call.path.endsWith("/perm_unrelated/reply"))).toBe(false)
      expect(setup.calls.some((call) => call.path.endsWith("/interrupt"))).toBe(false)
      expect(result.stdout).toContain("CLI closure completed")
    } finally {
      await setup.server.stop(true)
    }
  },
)

test("run creation options reject conflicts before resolving a server", async () => {
  await using home = await tmpdir()
  const setup = await fixture()
  try {
    for (const args of [
      ["--profile", "closure.yaml", "--adopt-agent", "closure-agent.md"],
      ...["--profile", "--adopt-agent"].flatMap((flag) => [
        [flag, "asset", "--session", "ses_existing"],
        [flag, "asset", "--continue"],
        [flag, "asset", "--fork"],
        [flag, "asset", "--agent", "build"],
      ]),
    ]) {
      const result = await run(setup.server.url.toString(), args, home.path)
      expect(result.exitCode).toBe(1)
      expect(result.stdout + result.stderr).toContain("cannot be combined")
    }
    expect(setup.calls).toEqual([])
  } finally {
    await setup.server.stop(true)
  }
})

test("Profile revision conflict after preview stops before prompt admission", async () => {
  await using home = await tmpdir()
  const setup = await fixture({ changed: true })
  try {
    const result = await run(setup.server.url.toString(), ["--profile", profile.relativePath], home.path)
    expect(result.exitCode).toBe(1)
    expect(setup.calls.some((call) => call.path === "/custom-composition/adopt")).toBe(true)
    expect(setup.calls.some((call) => call.path.endsWith("/prompt"))).toBe(false)
  } finally {
    await setup.server.stop(true)
  }
})

test("invalid Agent preview prevents Coding creation and prompt admission", async () => {
  await using home = await tmpdir()
  const setup = await fixture({ invalidAgent: true })
  try {
    const result = await run(setup.server.url.toString(), ["--adopt-agent", "closure-agent.md"], home.path)
    expect(result.exitCode).toBe(1)
    expect(setup.calls.some((call) => call.path === "/api/session/plan-agent")).toBe(true)
    expect(setup.calls.some((call) => call.path === "/api/session" && call.method === "POST")).toBe(false)
    expect(setup.calls.some((call) => call.path.endsWith("/prompt"))).toBe(false)
  } finally {
    await setup.server.stop(true)
  }
})
