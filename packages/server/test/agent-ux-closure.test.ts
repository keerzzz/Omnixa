import { expect } from "bun:test"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { TestLLM } from "@omnixa/ai/testing"
import { Agent } from "@omnixa/core/agent"
import { AgentAssetService } from "@omnixa/core/agent-asset-service"
import { Credential } from "@omnixa/core/credential"
import { EventTable } from "@omnixa/core/event/sql"
import { McpCredentialBindingStore } from "@omnixa/core/mcp/binding/store"
import { McpConnection } from "@omnixa/core/mcp/connection"
import { Model } from "@omnixa/core/model"
import { Permission } from "@omnixa/core/permission"
import { Provider } from "@omnixa/core/provider"
import { Session } from "@omnixa/core/session"
import { SessionMessage } from "@omnixa/core/session/message"
import { Tool } from "@omnixa/core/tool"
import { AgentAsset } from "@omnixa/schema/agent-asset"
import { AssetPublication } from "@omnixa/schema/asset-publication"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { Integration } from "@omnixa/schema/integration"
import { MCPAsset } from "@omnixa/schema/mcp-asset"
import { McpScope } from "@omnixa/schema/mcp-scope"
import { SessionTask } from "@omnixa/schema/session-task"
import { Shell } from "@omnixa/schema/shell"
import { Hash } from "@omnixa/util/hash"
import { eq } from "drizzle-orm"
import { Context, Deferred, Effect, Fiber, Schema, Stream, Struct } from "effect"
import { isolatedEnv } from "../../cli/test/fixture/environment"
import { withEnv } from "../../core/test/fixture/env"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { awaitWithTimeout, it } from "../../core/test/lib/effect"
import { locationRefForRoute } from "../src/middleware/workspace-routing"
import { AssetHttpFixture } from "./fixture/asset-http"

const model = Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("closure-model") })
const setup = Effect.fnUntraced(function* (files: readonly { relativePath: string; content: string }[]) {
  const test = yield* AssetHttpFixture.setup({
    prefix: "omnixa-agent-ux-closure-",
    assetDirectory: ".omnixa/agents",
    model,
    files: [],
    prepare: async (directory) => {
      await Promise.all(
        files.map(async (file) => {
          await mkdir(path.dirname(path.join(directory, file.relativePath)), { recursive: true })
          await Bun.write(path.join(directory, file.relativePath), file.content)
        }),
      )
    },
  })
  yield* useOfflineCatalog([
    {
      info: Provider.Info.make({
        ...Provider.Info.empty(model.providerID),
        activation: "enabled",
        package: "@omnixa/ai/providers/openai/responses",
      }),
      models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
    },
  ]).pipe(Effect.provideContext(test.local))
  yield* Context.get(test.local, Model.Service).transform((editor) => editor.default.set(model.providerID, model.id))
  const coordinator = yield* test.sessions.create({
    title: "Closure coordinator",
    mode: "work",
    agent: Agent.ID.make("meta"),
    control: "meta",
    model,
    location: locationRefForRoute({ directory: test.directory }),
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
  })
  return { ...test, coordinator }
})
type Fixture = Effect.Success<ReturnType<typeof setup>>

const responseBody = Effect.fnUntraced(function* (response: Response) {
  if (response.status !== 200) throw new Error(`${response.status}: ${yield* Effect.promise(() => response.text())}`)
  return yield* Effect.promise(() => response.json())
})

const completedTool = Effect.fnUntraced(function* (test: Fixture, sessionID: Session.ID, id: string) {
  const messages = yield* test.sessions.context(sessionID)
  const found = messages
    .flatMap((message) =>
      message.type === "assistant"
        ? message.content.flatMap((tool) =>
            tool.type === "tool" && tool.id === id ? [{ messageID: message.id, tool }] : [],
          )
        : [],
    )
    .at(-1)
  if (!found || found.tool.state.status !== "completed")
    throw new Error(`Tool ${id} did not complete: ${JSON.stringify(found)}`)
  // This flag means provider-hosted execution; these are real local tool leaves.
  expect(found.tool.executed).toBe(false)
  return { messageID: found.messageID, tool: found.tool, state: found.tool.state }
})

const script = (test: Fixture, responses: (TestLLM.Response | (() => TestLLM.Response))[], feedback?: string) =>
  test.llm.serve((request) => {
    if (request.tools.length === 0 && request.generation?.maxTokens === undefined)
      return TestLLM.text("Closure task", "title")
    if (JSON.stringify(request.system).includes("You are Omnixa Meta Agent."))
      return TestLLM.text("Received the durable task result.", "coordinator")
    if (feedback !== undefined)
      expect(
        request.messages
          .flatMap((message) =>
            message.role === "user" ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])) : [],
          )
          .join("\n"),
      ).toContain(feedback)
    const response = responses.shift()
    if (response === undefined) return Stream.die(new Error("Unexpected closure model request"))
    return typeof response === "function" ? response() : response
  })

const prompt = Effect.fnUntraced(function* (test: Fixture, sessionID: Session.ID, text: string) {
  yield* responseBody(yield* test.request(`/api/session/${sessionID}/prompt`, { body: { text } }))
  yield* awaitWithTimeout(test.sessions.wait(sessionID), `${text} did not settle`, "20 seconds")
})

// Two revisions and four user scenarios share the actual proposal/save/readback chain.
const saveProfile = Effect.fnUntraced(function* (
  test: Fixture,
  input: {
    id: string
    version: number
    inputPath: string
    goal: string
    acceptance: string
    previous?: { agent: AgentAsset.Info; profile: CustomProfile.Info }
    failure?: { operation: SessionTask.OperationInfo; diagnostic: string }
  },
) {
  const failure = input.failure
  const feedback = failure
    ? yield* Effect.gen(function* () {
        const failed = Schema.decodeUnknownSync(SessionTask.OperationInfo)(
          yield* responseBody(
            yield* test.request(
              `/session/${failure.operation.sourceSessionID}/task/operations/${failure.operation.operationID}`,
            ),
          ),
        )
        // The coordinator can consume the settled result between the two reads.
        expect(Struct.omit(failed, ["consumers", "updatedAt"])).toEqual(
          Struct.omit(failure.operation, ["consumers", "updatedAt"]),
        )
        expect(failed.updatedAt).toBeGreaterThanOrEqual(failure.operation.updatedAt)
        expect(failed.consumers ?? []).toEqual(expect.arrayContaining(failure.operation.consumers ?? []))
        expect(failed.result?.verification?.status).toBe("failed")
        expect(failed.result?.verification?.claims).toHaveLength(1)
        const claim = failed.result?.verification?.claims[0]
        if (!claim?.source) throw new Error("The prior failed operation has no actual tool source")
        expect(claim).toMatchObject({ status: "failed", kind: "command", exit: 1 })
        const tool = yield* completedTool(test, claim.source.sessionID, claim.source.id)
        expect(tool.messageID).toBe(claim.source.messageID)
        const actual = Schema.decodeUnknownSync(Shell.CommandResult)(tool.state.metadata?.commandResult)
        expect(actual.exit).toBe(claim.exit)
        expect(claim.outputDigest).toBe(actual.outputDigest)
        expect(tool.state.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")).toContain(
          failure.diagnostic,
        )
        return `<failed_operation>\n${JSON.stringify({
          operation: Schema.encodeSync(SessionTask.OperationInfo)(failed),
          commandResult: Schema.encodeSync(Shell.CommandResult)(actual),
          tool: Schema.encodeSync(SessionMessage.AssistantTool)(tool.tool),
        })}\n</failed_operation>`
      })
    : undefined
  const creator = yield* test.sessions.create({
    title: `${input.id} creator ${input.version}`,
    mode: "chat",
    agent: Agent.defaultID,
    model,
    location: locationRefForRoute({ directory: test.directory }),
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
  })
  const candidate = Schema.decodeUnknownSync(AgentAsset.Candidate)({
    name: `${input.id}-worker`,
    description: input.goal,
    relativePath: `${input.id}-worker.md`,
    config: 'mode: primary\nsteps: 30\npermissions:\n  - action: "*"\n    resource: "*"\n    effect: allow',
    source: `${input.id.toUpperCase()}_AGENT_V${input.version}\n${input.goal}\nRead the current inputs, produce the requested files, and run the exact acceptance command.\n`,
  })
  const draft = (source: { messageID: SessionMessage.ID; id: string }) => ({
    name: `${input.id} closure`,
    description: input.goal,
    relativePath: `${input.id}.yaml`,
    goal: input.goal,
    inputs: [input.inputPath],
    deliverables: ["Files and actual command evidence"],
    acceptance: [input.acceptance],
    draft: { agents: [], bindings: {}, presentation: "native", requestedCapabilities: [], mcpBindings: [] },
    dependencies: [
      { kind: "agent", candidate: Schema.encodeSync(AgentAsset.Candidate)(candidate), root: true, source },
    ],
  })
  const profileProposal = (id: string) =>
    Stream.unwrap(
      completedTool(test, creator.id, "propose-agent").pipe(
        Effect.map((proposal) =>
          Stream.fromIterable(
            TestLLM.tool(id, "propose_custom_profile", draft({ messageID: proposal.messageID, id: proposal.tool.id })),
          ),
        ),
        Effect.orDie,
      ),
    )
  yield* script(
    test,
    [
      TestLLM.tool("discover", "list_assets", {}),
      TestLLM.tool("read-input", "read", { path: input.inputPath }),
      TestLLM.tool("propose-agent", "propose_agent_asset", {
        ...candidate,
        ...(input.previous ? { baseRevision: input.previous.agent.revision } : {}),
      }),
      () => profileProposal("profile-pending"),
      TestLLM.tool("save-agent", "apply_asset", {
        kind: "agent",
        candidate,
        baseRevision: input.previous?.agent.revision ?? null,
        overwrite: input.previous !== undefined,
      }),
      () => profileProposal("profile-ready"),
      () =>
        Stream.unwrap(
          completedTool(test, creator.id, "profile-ready").pipe(
            Effect.map((result) => {
              const ready = Schema.decodeUnknownSync(CustomProfileProposal.Output)(result.state.metadata)
              if (ready.status !== "ready") throw new Error(`Profile stayed pending: ${JSON.stringify(ready)}`)
              return Stream.fromIterable(
                TestLLM.tool("save-profile", "apply_asset", {
                  kind: "custom-profile",
                  candidate: Schema.encodeSync(CustomProfile.Candidate)(ready.candidate),
                  baseRevision: input.previous?.profile.revision ?? null,
                  overwrite: input.previous !== undefined,
                }),
              )
            }),
            Effect.orDie,
          ),
        ),
      TestLLM.text("Saved the exact reusable profile.", "saved"),
    ],
    feedback,
  )
  yield* prompt(
    test,
    creator.id,
    `${input.goal} Save revision ${input.version}; acceptance: ${input.acceptance}${feedback === undefined ? "" : `\nRevise the saved solution from this failed operation and its actual command diagnostic.\n${feedback}`}`,
  )
  if (feedback !== undefined)
    console.info("CLOSURE_REVISION_EVIDENCE " + JSON.stringify({ scenario: input.id, creatorID: creator.id, feedback }))
  const pendingTool = yield* completedTool(test, creator.id, "profile-pending")
  const pending = Schema.decodeUnknownSync(CustomProfileProposal.Output)(pendingTool.state.metadata)
  expect(pending.status).toBe("pending")
  expect(pending).not.toHaveProperty("candidate")
  expect(pending).not.toHaveProperty("plan")
  const ready = Schema.decodeUnknownSync(CustomProfileProposal.Output)(
    (yield* completedTool(test, creator.id, "profile-ready")).state.metadata,
  )
  if (ready.status !== "ready") throw new Error("Canonical Profile did not become ready")
  expect(ready.plan.valid).toBe(true)
  const requests = (yield* test.llm.requests()).length
  const proposalQuery = new URLSearchParams({ messageID: pendingTool.messageID, id: pendingTool.tool.id })
  const refreshed = Schema.decodeUnknownSync(CustomProfileProposal.Output)(
    yield* responseBody(yield* test.request(`/session/${creator.id}/custom-profile/proposal?${proposalQuery}`)),
  )
  expect(refreshed.status).toBe("ready")
  if (refreshed.status !== "ready") throw new Error("Persisted pending proposal did not refresh")
  expect(refreshed.candidate).toEqual(ready.candidate)
  expect((yield* test.llm.requests()).length).toBe(requests)
  const otherLocation = yield* test.request(`/session/${creator.id}/custom-profile/proposal?${proposalQuery}`, {
    directory: test.other,
  })
  expect(otherLocation.status).toBe(409)
  yield* completedTool(test, creator.id, "discover")
  yield* completedTool(test, creator.id, "read-input")
  yield* completedTool(test, creator.id, "propose-agent")
  yield* completedTool(test, creator.id, "save-agent")
  yield* completedTool(test, creator.id, "save-profile")
  const agent = Schema.decodeUnknownSync(AgentAsset.Info)(
    yield* responseBody(yield* test.request(`/agent-asset/content?path=${candidate.relativePath}`)),
  )
  const profile = Schema.decodeUnknownSync(CustomProfile.Info)(
    yield* responseBody(yield* test.request(`/custom-profile/content?path=${input.id}.yaml`)),
  )
  expect(agent.config).toBe(candidate.config)
  expect(agent.source).toBe(candidate.source)
  expect(profile.profile).toEqual(ready.candidate.profile)
  expect(profile.profile.root).toMatchObject({
    source: "asset",
    relativePath: agent.relativePath,
    revision: agent.revision,
  })
  expect(
    Hash.sha256(
      Buffer.from(
        yield* Effect.promise(() =>
          Bun.file(path.join(test.directory, ".omnixa/agents", agent.relativePath)).arrayBuffer(),
        ),
      ),
    ),
  ).toBe(agent.revision)
  expect(
    yield* Effect.promise(() => Bun.file(path.join(test.directory, ".omnixa/agents", agent.relativePath)).text()),
  ).toBe(AgentAssetService.render(candidate))
  return { creator, agent, profile }
})

const run = Effect.fnUntraced(function* (
  test: Fixture,
  input: {
    profile?: CustomProfile.Info
    existing?: Session.ID
    text: string
    command: string
    responses: (TestLLM.Response | (() => TestLLM.Response))[]
  },
) {
  const composition = input.profile
    ? new Composition.ProfileInput({
        source: "profile",
        profilePath: input.profile.relativePath,
        profileRevision: Composition.Revision.make(input.profile.revision),
      })
    : undefined
  const plan = composition
    ? Schema.decodeUnknownSync(Composition.Plan)(
        yield* responseBody(yield* test.request("/custom-composition/plan", { body: composition })),
      )
    : undefined
  if (plan) expect(plan.valid).toBe(true)
  const target = input.existing
    ? new SessionTask.OperationExistingRootTarget({ type: "existing_root", sessionID: input.existing })
    : new SessionTask.OperationNewRootTarget({
        type: "new_root",
        mode: "custom",
        model,
        composition,
        expectedPlanDigest: plan?.digest,
        title: input.text,
      })
  const request = new SessionTask.OperationRequest({
    operationID: SessionTask.OperationID.create(),
    inputID: SessionMessage.ID.create(),
    target,
    prompt: input.text,
    delivery: "queue",
    resume: true,
    acceptance: [{ kind: "command", claim: input.text, command: input.command, cwd: "." }],
  })
  const approvals: Permission.Request[] = []
  const permissions = Context.get(test.local, Permission.Service)
  yield* test.approvalPresence.bindResponder({
    location: locationRefForRoute({ directory: test.directory }),
    custom: true,
  })
  yield* test.bus.subscribe(Permission.Event.Asked).pipe(
    Stream.runForEach((event) =>
      Effect.gen(function* () {
        const operation = yield* test.tasks.operation({
          sessionID: test.coordinator.id,
          operationID: request.operationID,
        })
        if (operation?.targetSessionID !== event.data.sessionID) return
        approvals.push(event.data)
        yield* permissions.reply({ requestID: event.data.id, reply: "once" })
      }),
    ),
    Effect.forkScoped({ startImmediately: true }),
  )
  yield* script(test, input.responses)
  const admitted = Schema.decodeUnknownSync(SessionTask.OperationInfo)(
    yield* responseBody(
      yield* test.request(`/session/${test.coordinator.id}/task/dispatch`, {
        body: Schema.encodeSync(SessionTask.OperationRequest)(request),
      }),
    ),
  )
  if (!admitted.targetSessionID) throw new Error(`Operation has no target: ${JSON.stringify(admitted)}`)
  const settled = yield* awaitWithTimeout(
    test.sessions.waitTaskOperation({ sessionID: test.coordinator.id, operationID: request.operationID }),
    "Closure operation did not settle",
    "20 seconds",
  )
  expect(settled.phase).toBe("settled")
  expect(settled.source).toMatchObject({ type: "user_coordination" })
  expect(settled.result?.inputID).toBe(request.inputID)
  expect(settled.result?.digest).toMatch(/^[a-f0-9]{64}$/)
  const sessionID = admitted.targetSessionID
  const session = yield* test.sessions.get(sessionID)
  expect(session).toMatchObject({ mode: "custom", location: locationRefForRoute({ directory: test.directory }) })
  expect(session.parentID).toBeUndefined()
  expect(session.attended).not.toBe(false)
  const toolFailures = (yield* test.sessions.context(sessionID)).flatMap((message) =>
    message.type === "assistant"
      ? message.content.filter((part) => part.type === "tool" && part.state.status !== "completed")
      : [],
  )
  expect(toolFailures).toEqual([])
  const snapshot = yield* test.compositions.get(sessionID)
  expect(snapshot.version).toBe(2)
  expect(settled.result?.verification?.compositionDigest).toBe(snapshot.digest)
  if (plan) expect(snapshot.digest).toBe(plan.digest)
  const claim = settled.result?.verification?.claims[0]
  if (!claim?.source) throw new Error(`No actual command source: ${JSON.stringify(settled)}`)
  const tool = yield* completedTool(test, sessionID, claim.source.id)
  expect(
    approvals.some(
      (approval) =>
        approval.sessionID === sessionID &&
        approval.source?.type === "tool" &&
        approval.source.messageID === tool.messageID &&
        approval.source.id === tool.tool.id,
    ),
  ).toBe(true)
  expect(yield* permissions.forSession(sessionID)).toEqual([])
  const actual = Schema.decodeUnknownSync(Shell.CommandResult)(tool.state.metadata?.commandResult)
  expect(actual.command).toBe(input.command)
  expect(actual.cwd).toBe(test.directory)
  expect(claim.source).toEqual({ sessionID, messageID: tool.messageID, id: tool.tool.id })
  expect(claim.outputDigest).toBe(actual.outputDigest)
  expect(
    yield* responseBody(yield* test.request(`/session/${test.coordinator.id}/task/operations/${request.operationID}`)),
  ).toMatchObject({ result: Schema.encodeSync(SessionTask.OperationResultRef)(settled.result!) })
  expect(
    (yield* test.sessions.reconcileTaskOperation({ sessionID: test.coordinator.id, operationID: request.operationID }))
      ?.result,
  ).toEqual(settled.result)
  console.info(
    "CLOSURE_APPROVAL_EVIDENCE " +
      JSON.stringify({
        operationID: request.operationID,
        sessionID,
        attended: session.attended !== false,
        approvals: approvals.map((approval) => ({
          request: Schema.encodeSync(Permission.Request)(approval),
          reply: "once",
        })),
      }),
  )
  return { sessionID, settled, snapshot, actual }
}, Effect.scoped)

const write = (id: string, file: string, content: string) => TestLLM.tool(id, "write", { path: file, content })
const read = (id: string, file: string) => TestLLM.tool(id, "read", { path: file })
const command = (value: string) =>
  TestLLM.tool("acceptance", "shell", { command: value, workdir: ".", timeout: 10_000 })
const done = () => TestLLM.text("The requested command result is recorded.", "done")
const enabled = { OMNIXA_CUSTOM_MODE: "true", OMNIXA_EXPERIMENTAL_CHAT_ASSET: "true" }

const report = Effect.fnUntraced(function* (
  test: Fixture,
  scenario: string,
  operations: SessionTask.OperationInfo[],
  files: string[],
) {
  const artifacts = yield* Effect.forEach(files, (file) =>
    Effect.gen(function* () {
      const content = yield* Effect.promise(() => Bun.file(path.join(test.directory, file)).text())
      return { path: file, content, sha256: Hash.sha256(Buffer.from(content)) }
    }),
  )
  console.info(
    "CLOSURE_EVIDENCE " +
      JSON.stringify({
        scenario,
        model,
        operations: operations.map((operation) => Schema.encodeSync(SessionTask.OperationInfo)(operation)),
        artifacts,
        ...(scenario === "K1"
          ? {
              contentRubric: {
                status: "pending_human",
                criteria: [
                  "Accuracy against source lines",
                  "Traceable citations",
                  "Clear concise findings",
                  "Proportionate caveats",
                ],
              },
            }
          : {}),
      }),
  )
})

it.live(
  "P2 lets the real Runner discover, propose, save, wait for the exact credential, call and withdraw a local MCP capability",
  () =>
    withEnv(enabled, () =>
      Effect.gen(function* () {
        const candidate = Schema.decodeUnknownSync(MCPAsset.Candidate)({
          name: "closure",
          description: "Controlled local evidence echo",
          relativePath: "closure.md",
          command: process.execPath,
          args: [path.join(import.meta.dir, "../../core/test/fixture/mcp/fake-mcp-server.mjs"), "credentialcheck"],
          env: {},
          configJson: "{}",
        })
        const credentialRef = McpScope.CredentialRef.make("cred_" + "e".repeat(32))
        const test = yield* setup([
          {
            relativePath: "capability-request.json",
            content: JSON.stringify({
              goal: "Return echo:runner-proof through a reusable local MCP capability",
              candidate,
              credentialRef,
            }),
          },
        ])
        const connections = Context.get(test.local, McpConnection.Service)
        const bindings = Context.get(test.local, McpCredentialBindingStore.Service)
        const credentials = test.credentials
        const permissions = Context.get(test.local, Permission.Service)
        const tools = Context.get(test.local, Tool.Service)
        yield* test.approvalPresence.bindResponder({
          location: locationRefForRoute({ directory: test.directory }),
          custom: true,
        })
        const session = yield* test.sessions.create({
          title: "Extend the missing evidence capability",
          mode: "coding",
          agent: Agent.defaultID,
          model,
          location: locationRefForRoute({ directory: test.directory }),
          permissions: [
            { action: "*", resource: "*", effect: "allow" },
            { action: "edit", resource: "*", effect: "ask" },
            { action: "mcp_closure_echo", resource: "*", effect: "ask" },
          ],
        })
        const approvals = new Map([
          ["p2-save-mcp", yield* Deferred.make<Permission.Request>()],
          ["p2-save-profile", yield* Deferred.make<Permission.Request>()],
          ["p2-echo", yield* Deferred.make<Permission.Request>()],
          ["p2-after-revoke", yield* Deferred.make<Permission.Request>()],
        ])
        const unsubscribe = yield* test.bus.listen((event) => {
          if (event.type !== Permission.Event.Asked.type) return Effect.void
          const request = Schema.decodeUnknownSync(Permission.Request)(event.data)
          if (request.sessionID !== session.id || request.source?.type !== "tool") return Effect.void
          const gate = approvals.get(request.source.id)
          return gate === undefined ? Effect.void : Deferred.succeed(gate, request).pipe(Effect.asVoid)
        })
        yield* Effect.addFinalizer(() => unsubscribe)
        const ask = (id: string, execution: Fiber.Fiber<void, unknown>) => {
          const gate = approvals.get(id)
          if (gate === undefined) throw new Error("Unknown P2 approval " + id)
          return awaitWithTimeout(
            Effect.raceFirst(
              Deferred.await(gate),
              Fiber.join(execution).pipe(
                Effect.andThen(
                  Effect.gen(function* () {
                    return yield* Effect.fail(
                      new Error(
                        `Runner settled before approval ${id}: ${JSON.stringify(yield* test.sessions.context(session.id))}`,
                      ),
                    )
                  }),
                ),
              ),
            ),
            "Runner did not ask its real Permission owner for " + id,
            "10 seconds",
          )
        }
        const inventory = (id: string) =>
          completedTool(test, session.id, id).pipe(
            Effect.map((result) => Schema.decodeUnknownSync(AssetPublication.Json)(result.state.metadata?.publication)),
          )
        yield* script(test, [
          TestLLM.tool("p2-missing", "list_assets", {}),
          TestLLM.tool("p2-search-missing", "execute", {
            code: 'return search({ query: "mcp_closure_echo" }).items.some(item => item.path === "tools.mcp_closure_echo");',
          }),
          read("p2-requirement", "capability-request.json"),
          TestLLM.tool("p2-propose-mcp", "propose_mcp_asset", Schema.encodeSync(MCPAsset.Candidate)(candidate)),
          TestLLM.tool("p2-save-mcp", "apply_asset", { kind: "mcp", candidate, baseRevision: null, overwrite: false }),
          () =>
            Stream.unwrap(
              completedTool(test, session.id, "p2-propose-mcp").pipe(
                Effect.map((proposal) =>
                  Stream.fromIterable(
                    TestLLM.tool("p2-profile-ready", "propose_custom_profile", {
                      name: "Closure capability",
                      description: "Exact local MCP evidence capability",
                      relativePath: "closure.yaml",
                      goal: "Echo the requested evidence through the saved local MCP capability",
                      inputs: ["capability-request.json"],
                      deliverables: ["Actual MCP echo result"],
                      acceptance: ["The MCP result contains echo:runner-proof"],
                      draft: {
                        root: { source: "builtin", id: "build" },
                        agents: [],
                        bindings: {},
                        presentation: "native",
                        requestedCapabilities: [],
                        mcpBindings: [],
                      },
                      dependencies: [
                        {
                          kind: "mcp",
                          candidate,
                          source: { messageID: proposal.messageID, id: proposal.tool.id },
                          binding: {
                            serverName: "closure",
                            transport: "stdio",
                            command: [candidate.command, ...candidate.args],
                            credentialRef,
                          },
                        },
                      ],
                    }),
                  ),
                ),
                Effect.orDie,
              ),
            ),
          () =>
            Stream.unwrap(
              completedTool(test, session.id, "p2-profile-ready").pipe(
                Effect.map((result) => {
                  const ready = Schema.decodeUnknownSync(CustomProfileProposal.Output)(result.state.metadata)
                  if (ready.status !== "ready")
                    throw new Error("Saved MCP dependency did not produce a canonical Profile")
                  return Stream.fromIterable(
                    TestLLM.tool("p2-save-profile", "apply_asset", {
                      kind: "custom-profile",
                      candidate: Schema.encodeSync(CustomProfile.Candidate)(ready.candidate),
                      baseRevision: null,
                      overwrite: false,
                    }),
                  )
                }),
                Effect.orDie,
              ),
            ),
          TestLLM.tool("p2-unbound", "list_assets", {}),
          TestLLM.text(
            "The reusable declaration is saved. Its exact local credential binding must be supplied before I can call it.",
            "p2-wait-binding",
          ),
        ])
        const creating = yield* prompt(
          test,
          session.id,
          "I need to echo runner-proof through the external evidence capability described in capability-request.json. Discover what is available, propose and save the missing reusable capability and Profile, and wait when the exact credential is unavailable.",
        ).pipe(Effect.forkScoped)
        const saveMcp = yield* ask("p2-save-mcp", creating)
        expect(saveMcp).toMatchObject({
          action: "edit",
          resources: [".omnixa/mcps/closure.md"],
          source: { type: "tool", id: "p2-save-mcp" },
        })
        expect(
          yield* Effect.promise(() => Bun.file(path.join(test.directory, ".omnixa/mcps/closure.md")).exists()),
        ).toBe(false)
        expect(yield* connections.connections()).toEqual([])
        expect(
          (yield* test.request("/api/session/" + session.id + "/permission/" + saveMcp.id + "/reply", {
            body: { decision: "once" },
          })).status,
        ).toBe(204)
        const saveProfile = yield* ask("p2-save-profile", creating)
        expect(saveProfile).toMatchObject({ action: "edit", resources: [".omnixa/custom-profiles/closure.yaml"] })
        expect(
          yield* Effect.promise(() =>
            Bun.file(path.join(test.directory, ".omnixa/custom-profiles/closure.yaml")).exists(),
          ),
        ).toBe(false)
        expect(
          (yield* test.request("/api/session/" + session.id + "/permission/" + saveProfile.id + "/reply", {
            body: { decision: "once" },
          })).status,
        ).toBe(204)
        yield* Fiber.join(creating)
        expect((yield* inventory("p2-missing")).runtime.mcp).toEqual([])
        expect((yield* completedTool(test, session.id, "p2-search-missing")).state.content).toEqual([
          { type: "text", text: "false" },
        ])
        expect((yield* inventory("p2-unbound")).runtime.mcp).toMatchObject([{ state: "missing-binding", tools: [] }])
        const declaration = Schema.decodeUnknownSync(MCPAsset.Info)(
          yield* responseBody(yield* test.request("/mcp-asset/content?path=closure.md")),
        )
        const profile = Schema.decodeUnknownSync(CustomProfile.Info)(
          yield* responseBody(yield* test.request("/custom-profile/content?path=closure.yaml")),
        )
        const binding = profile.profile.mcpBindings[0]
        if (binding === undefined) throw new Error("The saved Profile omitted its exact MCP binding")
        expect(binding).toEqual({
          serverName: "closure",
          transport: "stdio",
          command: [declaration.command, ...declaration.args],
          credentialRef,
          ref: { relativePath: declaration.relativePath, revision: Composition.Revision.make(declaration.revision) },
        })
        expect(declaration).toMatchObject(candidate)
        expect(yield* connections.facts()).toEqual([])
        expect((yield* tools.list()).some((tool) => tool.id === "mcp_closure_echo")).toBe(false)

        // The user supplies credentials through the existing owners; the model never receives secret material.
        const admitted = yield* bindings.bind({ serverName: binding.serverName, credentialRef })
        yield* credentials.create({
          id: Credential.ID.make("cred_" + "f".repeat(32)),
          integrationID: Integration.ID.make("int_closure"),
          value: Schema.decodeUnknownSync(Credential.Key)({ type: "key", key: "unrelated-closure-material" }),
        })
        expect(yield* connections.connect({ binding }).pipe(Effect.result)).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "McpConnection.CredentialMissingError", credentialRef },
        })
        expect(yield* connections.connections()).toEqual([])
        yield* script(test, [
          TestLLM.tool("p2-missing-exact-credential", "list_assets", {}),
          TestLLM.text(
            "The supplied credential belongs to the same integration but not this exact binding. I am waiting for the saved credential reference.",
            "p2-wait-exact",
          ),
        ])
        yield* prompt(
          test,
          session.id,
          "A credential for this integration is available. Recheck readiness and continue only if the exact saved reference is satisfied.",
        )
        expect((yield* inventory("p2-missing-exact-credential")).runtime.mcp).toMatchObject([
          { state: "missing-credential", credentialStatus: "missing", tools: [] },
        ])
        expect((yield* tools.list()).some((tool) => tool.id === "mcp_closure_echo")).toBe(false)
        yield* credentials.create({
          id: Credential.ID.make(credentialRef),
          integrationID: Integration.ID.make("int_closure"),
          value: Schema.decodeUnknownSync(Credential.Key)({ type: "key", key: "fixture-secret-material" }),
        })
        yield* connections.connect({ binding })
        expect(yield* connections.facts()).toMatchObject([
          {
            serverName: "closure",
            ref: binding.ref,
            credentialRef,
            health: "ready",
            tools: ["mcp_closure_echo", "mcp_closure_desc"],
          },
        ])
        expect((yield* tools.list()).some((tool) => tool.id === "mcp_closure_echo")).toBe(true)
        yield* script(test, [
          TestLLM.tool("p2-registered", "list_assets", {}),
          TestLLM.tool("p2-search-registered", "execute", {
            code: 'return search({ query: "mcp_closure_echo" }).items.some(item => item.path === "tools.mcp_closure_echo");',
          }),
          TestLLM.tool("p2-echo", "execute", { code: 'return await tools.mcp_closure_echo({ msg: "runner-proof" });' }),
          TestLLM.text("The external capability returned echo:runner-proof.", "p2-called"),
        ])
        const calling = yield* prompt(
          test,
          session.id,
          "The exact local credential is now supplied. Recheck and call the new evidence tool with runner-proof.",
        ).pipe(Effect.forkScoped)
        const approval = yield* ask("p2-echo", calling)
        expect(approval).toMatchObject({ action: "mcp_closure_echo", source: { type: "tool", id: "p2-echo" } })
        expect(
          (yield* test.sessions.context(session.id)).flatMap((message) =>
            message.type === "assistant" ? message.content : [],
          ),
        ).toContainEqual(
          expect.objectContaining({
            type: "tool",
            id: "p2-echo",
            state: expect.objectContaining({ status: "running" }),
          }),
        )
        expect(
          (yield* test.request("/api/session/" + session.id + "/permission/" + approval.id + "/reply", {
            body: { decision: "always" },
          })).status,
        ).toBe(204)
        yield* Fiber.join(calling)
        expect((yield* inventory("p2-registered")).runtime.mcp).toMatchObject([
          {
            state: "registered",
            health: "ready",
            credentialStatus: "available",
            tools: ["mcp_closure_echo", "mcp_closure_desc"],
          },
        ])
        expect((yield* completedTool(test, session.id, "p2-search-registered")).state.content).toEqual([
          { type: "text", text: "true" },
        ])
        const called = yield* completedTool(test, session.id, "p2-echo")
        expect(called.tool.name).toBe("execute")
        expect(called.state.metadata).toMatchObject({
          toolCalls: [{ tool: "mcp_closure_echo", status: "completed", input: { msg: "runner-proof" } }],
        })
        expect(called.state.metadata?.error).not.toBe(true)
        expect(JSON.stringify(called.state.content)).toContain("echo:runner-proof")
        const history = (yield* test.sessions.context(session.id)).find((message) => message.id === called.messageID)
        if (history === undefined) throw new Error("Runner MCP result was not projected into durable history")
        const original = JSON.stringify(history)

        yield* bindings.revoke(admitted.id, admitted.bindingRevision)
        yield* script(test, [
          TestLLM.tool("p2-revoked", "list_assets", {}),
          TestLLM.tool("p2-after-revoke", "execute", {
            code: 'return await tools.mcp_closure_echo({ msg: "must-not-run" });',
          }),
          TestLLM.text("The credential binding was revoked; the attempted call failed.", "p2-rejected"),
        ])
        const revoking = yield* prompt(
          test,
          session.id,
          "The exact binding has been revoked. Recheck it and verify the old capability can no longer complete a call.",
        ).pipe(Effect.forkScoped)
        const revokedApproval = yield* ask("p2-after-revoke", revoking)
        expect(revokedApproval).toMatchObject({
          sessionID: session.id,
          action: "mcp_closure_echo",
          resources: ["*"],
          source: { type: "tool", id: "p2-after-revoke" },
        })
        expect(
          (yield* test.request("/api/session/" + session.id + "/permission/" + revokedApproval.id + "/reply", {
            body: { decision: "once" },
          })).status,
        ).toBe(204)
        yield* awaitWithTimeout(Fiber.join(revoking), "Approved revoked Runner MCP call did not settle", "20 seconds")
        expect((yield* inventory("p2-revoked")).runtime.mcp).toMatchObject([
          { state: "revoked", credentialStatus: "revoked" },
        ])
        const rejected = yield* completedTool(test, session.id, "p2-after-revoke")
        expect(rejected.state.metadata).toMatchObject({
          error: true,
          toolCalls: [{ tool: "mcp_closure_echo", status: "error", input: { msg: "must-not-run" } }],
        })
        expect(JSON.stringify(rejected.state.content)).not.toContain("echo:must-not-run")
        yield* connections.disconnect(binding.serverName)
        expect((yield* tools.list()).some((tool) => tool.id === "mcp_closure_echo")).toBe(false)
        yield* script(test, [
          TestLLM.tool("p2-withdrawn", "list_assets", {}),
          TestLLM.tool("p2-search-withdrawn", "execute", {
            code: 'return search({ query: "mcp_closure_echo" }).items.some(item => item.path === "tools.mcp_closure_echo");',
          }),
          TestLLM.text("The tool has been withdrawn; its earlier successful result remains in history.", "p2-history"),
        ])
        yield* prompt(
          test,
          session.id,
          "The MCP connection is now withdrawn. Confirm readiness and retain the prior evidence.",
        )
        expect((yield* inventory("p2-withdrawn")).runtime.mcp).toMatchObject([{ state: "revoked", tools: [] }])
        expect((yield* completedTool(test, session.id, "p2-search-withdrawn")).state.content).toEqual([
          { type: "text", text: "false" },
        ])
        expect(
          JSON.stringify((yield* test.sessions.context(session.id)).find((message) => message.id === called.messageID)),
        ).toBe(original)
        const events = yield* test.database.db
          .select()
          .from(EventTable)
          .where(eq(EventTable.aggregate_id, session.id))
          .all()
        expect(
          events.filter((event) => event.type === "session.tool.called.1" && event.data.id === "p2-echo"),
        ).toHaveLength(1)
        expect(
          events.filter((event) => event.type === "session.tool.success.2" && event.data.id === "p2-echo"),
        ).toHaveLength(1)
        expect(JSON.stringify(yield* test.sessions.context(session.id))).not.toContain("fixture-secret-material")
        expect(JSON.stringify(yield* test.llm.requests())).not.toContain("fixture-secret-material")
        expect(JSON.stringify(events)).not.toContain("fixture-secret-material")
        expect(yield* permissions.forSession(session.id)).toEqual([])
        console.info(
          "CLOSURE_EVIDENCE " +
            JSON.stringify({
              scenario: "P2",
              sessionID: session.id,
              source: {
                messageID: called.messageID,
                id: called.tool.id,
                name: "execute",
                innerTool: "mcp_closure_echo",
              },
              declaration: { relativePath: declaration.relativePath, revision: declaration.revision },
              profile: { relativePath: profile.relativePath, revision: profile.revision },
              stateSequence: ["missing", "missing-binding", "missing-credential", "registered", "revoked", "withdrawn"],
              called: { input: called.state.input, content: called.state.content, metadata: called.state.metadata },
              revokedCall: {
                id: rejected.tool.id,
                approval: { request: Schema.encodeSync(Permission.Request)(revokedApproval), reply: "once" },
                content: rejected.state.content,
                metadata: rejected.state.metadata,
              },
              historyPreserved: true,
              pendingPermissions: [],
            }),
        )
      }),
    ),
  90_000,
)

it.live(
  "D1 repairs README drift through failed N, saved N+1, new adoption, changed input and real CLI reuse",
  () =>
    withEnv(enabled, () =>
      Effect.gen(function* () {
        const test = yield* setup([
          { relativePath: "contract.json", content: JSON.stringify({ entry: "src/start.mjs" }) },
          { relativePath: "README.md", content: "# Fixture\nRun bun old.mjs\n" },
          {
            relativePath: "verify.mjs",
            content: [
              'const expected = await Bun.file("contract.json").json()',
              'const readme = await Bun.file("README.md").text()',
              'if (!readme.includes(`Run bun ${expected.entry}\\n`) || readme.includes("old.mjs")) { console.error("README command drift"); process.exit(1) }',
              'console.log(JSON.stringify({ status: "passed", entry: expected.entry }))',
            ].join("\n"),
          },
        ])
        const first = yield* saveProfile(test, {
          id: "d1",
          version: 1,
          inputPath: "contract.json",
          goal: "Repair README launch instructions from the repository contract",
          acceptance: "bun verify.mjs",
        })
        const failed = yield* run(test, {
          profile: first.profile,
          text: "D1 first check",
          command: "bun verify.mjs",
          responses: [
            read("read-contract", "contract.json"),
            read("read-readme", "README.md"),
            write("wrong-edit", "README.md", "# Fixture\nRun bun src/legacy.mjs\n"),
            command("bun verify.mjs"),
            done(),
          ],
        })
        expect(failed.settled.result?.verification).toMatchObject({
          status: "failed",
          claims: [{ status: "failed", exit: 1 }],
        })
        const second = yield* saveProfile(test, {
          id: "d1",
          version: 2,
          inputPath: "README.md",
          goal: "Repair README launch instructions from the repository contract",
          acceptance: "bun verify.mjs",
          previous: first,
          failure: { operation: failed.settled, diagnostic: "README command drift" },
        })
        expect(second.agent.revision).not.toBe(first.agent.revision)
        expect(second.profile.revision).not.toBe(first.profile.revision)
        const passed = yield* run(test, {
          profile: second.profile,
          text: "D1 revised check",
          command: "bun verify.mjs",
          responses: [
            read("current-contract", "contract.json"),
            write("correct-edit", "README.md", "# Fixture\nRun bun src/start.mjs\n"),
            command("bun verify.mjs"),
            done(),
          ],
        })
        expect(passed.sessionID).not.toBe(failed.sessionID)
        expect(passed.snapshot.digest).not.toBe(failed.snapshot.digest)
        expect(passed.settled.result?.verification?.status).toBe("passed")
        expect((yield* test.compositions.get(failed.sessionID)).digest).toBe(failed.snapshot.digest)
        yield* Effect.promise(() =>
          Bun.write(path.join(test.directory, "contract.json"), JSON.stringify({ entry: "src/next.mjs" })),
        )
        const reused = yield* run(test, {
          existing: passed.sessionID,
          text: "D1 changed input",
          command: "bun verify.mjs",
          responses: [
            read("new-contract", "contract.json"),
            write("reuse-edit", "README.md", "# Fixture\nRun bun src/next.mjs\n"),
            command("bun verify.mjs"),
            done(),
          ],
        })
        expect(reused.settled.result?.verification?.status).toBe("passed")
        expect(reused.snapshot.digest).toBe(passed.snapshot.digest)
        const before = new Set((yield* test.sessions.list()).data.map((session) => session.id))
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: (request) => test.handler(request) }),
          ),
          (listener) => Effect.sync(() => listener.stop(true)),
        )
        const home = yield* tmpdirScoped("omnixa-closure-cli-")
        yield* script(test, [read("cli-current-contract", "contract.json"), command("bun verify.mjs"), done()])
        const child = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.spawn(
              [
                process.execPath,
                "--preload",
                path.resolve(import.meta.dir, "../../cli/dev/preload.ts"),
                path.resolve(import.meta.dir, "../../cli/src/index.ts"),
                "run",
                "--server",
                server.url.href,
                "--profile",
                second.profile.relativePath,
                "--auto",
                "--format",
                "json",
                "D1 CLI saved Profile reuse",
              ],
              {
                cwd: test.directory,
                env: isolatedEnv(home.path, { OMNIXA_PASSWORD: "secret", PWD: test.directory }),
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
              },
            ),
          ),
          (process) =>
            Effect.sync(() => {
              if (process.exitCode === null) process.kill()
            }),
        )
        const cli = yield* awaitWithTimeout(
          Effect.promise(async () => {
            const [exit, stdout, stderr] = await Promise.all([
              child.exited,
              new Response(child.stdout).text(),
              new Response(child.stderr).text(),
            ])
            return { exit, stdout, stderr }
          }),
          "D1 real CLI did not finish",
          "30 seconds",
        )
        expect(cli, JSON.stringify(cli)).toMatchObject({ exit: 0 })
        const created = (yield* test.sessions.list()).data.filter((session) => !before.has(session.id))
        expect(created).toHaveLength(1)
        expect(created[0].mode).toBe("custom")
        expect((yield* test.compositions.get(created[0].id)).digest).toBe(passed.snapshot.digest)
        const cliEvidence = yield* completedTool(test, created[0].id, "acceptance")
        expect(Schema.decodeUnknownSync(Shell.CommandResult)(cliEvidence.state.metadata?.commandResult)).toMatchObject({
          exit: 0,
          command: "bun verify.mjs",
          cwd: test.directory,
        })
        const requests = (yield* test.llm.requests()).map((request) => JSON.stringify(request))
        expect(requests.some((request) => request.includes("D1_AGENT_V1"))).toBe(true)
        expect(requests.some((request) => request.includes("D1_AGENT_V2"))).toBe(true)
        yield* report(test, "D1", [failed.settled, passed.settled, reused.settled], ["contract.json", "README.md"])
        console.info(
          "CLOSURE_CLI_EVIDENCE " +
            JSON.stringify({
              scenario: "D1",
              sessionID: created[0].id,
              profileRevision: second.profile.revision,
              compositionDigest: passed.snapshot.digest,
              commandResult: cliEvidence.state.metadata?.commandResult,
              exit: cli.exit,
            }),
        )
      }),
    ),
  90_000,
)

it.live(
  "K1 revises a known-source brief after numeric failure and reuses its frozen Profile with changed facts",
  () =>
    withEnv(enabled, () =>
      Effect.gen(function* () {
        const brief = (growth: number) =>
          `# Revenue brief\n## Findings\nRevenue rose ${growth}% from 120 to ${growth === 25 ? 150 : 180} million USD. [sources/metrics.md:L2-L3]\n## Caveat\nFigures are controlled fixture values.\n`
        const test = yield* setup([
          { relativePath: "sources/metrics.md", content: "# Revenue (million USD)\nQ1: 120\nQ2: 150\n" },
          {
            relativePath: "verify.mjs",
            content: [
              'const lines = (await Bun.file("sources/metrics.md").text()).trim().split("\\n")',
              'const first = Number(lines[1].split(": " )[1]); const last = Number(lines[2].split(": " )[1])',
              'const growth = (last - first) / first * 100; const brief = await Bun.file("brief.md").text()',
              'const required = ["# Revenue brief", "## Findings", `Revenue rose ${growth}% from ${first} to ${last} million USD.`, "[sources/metrics.md:L2-L3]", "## Caveat", "Figures are controlled fixture values."]',
              'if (!required.every((text) => brief.includes(text))) { console.error("Brief numeric, structure or citation mismatch"); process.exit(1) }',
              'console.log(JSON.stringify({status: "passed", first, last, growth, citation: "sources/metrics.md:L2-L3"}))',
            ].join("\n"),
          },
        ])
        const first = yield* saveProfile(test, {
          id: "k1",
          version: 1,
          inputPath: "sources/metrics.md",
          goal: "Write a sourced revenue brief with verifiable values and line references",
          acceptance: "bun verify.mjs plus human content rubric",
        })
        const failed = yield* run(test, {
          profile: first.profile,
          text: "K1 first brief",
          command: "bun verify.mjs",
          responses: [
            read("source-first", "sources/metrics.md"),
            write("wrong-brief", "brief.md", brief(25).replace("rose 25%", "rose 20%")),
            command("bun verify.mjs"),
            done(),
          ],
        })
        expect(failed.settled.result?.verification).toMatchObject({ status: "failed", claims: [{ exit: 1 }] })
        const second = yield* saveProfile(test, {
          id: "k1",
          version: 2,
          inputPath: "sources/metrics.md",
          goal: "Write a sourced revenue brief with verifiable values and line references",
          acceptance: "bun verify.mjs plus human content rubric",
          previous: first,
          failure: { operation: failed.settled, diagnostic: "Brief numeric, structure or citation mismatch" },
        })
        expect(second.profile.revision).not.toBe(first.profile.revision)
        const passed = yield* run(test, {
          profile: second.profile,
          text: "K1 revised brief",
          command: "bun verify.mjs",
          responses: [
            read("source-revised", "sources/metrics.md"),
            write("correct-brief", "brief.md", brief(25)),
            command("bun verify.mjs"),
            done(),
          ],
        })
        expect(passed.sessionID).not.toBe(failed.sessionID)
        expect(passed.settled.result?.verification?.status).toBe("passed")
        expect(yield* Effect.promise(() => Bun.file(path.join(test.directory, "brief.md")).text())).toBe(brief(25))
        yield* Effect.promise(() =>
          Bun.write(path.join(test.directory, "sources/metrics.md"), "# Revenue (million USD)\nQ1: 120\nQ2: 180\n"),
        )
        const reused = yield* run(test, {
          existing: passed.sessionID,
          text: "K1 updated source facts",
          command: "bun verify.mjs",
          responses: [
            read("source-updated", "sources/metrics.md"),
            write("updated-brief", "brief.md", brief(50)),
            command("bun verify.mjs"),
            done(),
          ],
        })
        expect(reused.settled.result?.verification?.status).toBe("passed")
        expect(reused.snapshot.digest).toBe(passed.snapshot.digest)
        expect(yield* Effect.promise(() => Bun.file(path.join(test.directory, "brief.md")).text())).toBe(brief(50))
        yield* report(test, "K1", [failed.settled, passed.settled, reused.settled], ["sources/metrics.md", "brief.md"])
        // Content quality is a separate human rubric; this test proves the stated mechanical facts only.
      }),
    ),
  60_000,
)

it.live(
  "D2 creates a real multi-file project and verifies its startup response through the saved Profile",
  () =>
    withEnv(enabled, () =>
      Effect.gen(function* () {
        const test = yield* setup([
          {
            relativePath: "requirements.md",
            content:
              "Create a local HTTP project. GET /health returns JSON {ok:true,name:closure}. Bind loopback on an ephemeral port. Smoke test must shut it down.\n",
          },
        ])
        const saved = yield* saveProfile(test, {
          id: "d2",
          version: 1,
          inputPath: "requirements.md",
          goal: "Create and smoke-test the requested local HTTP project",
          acceptance: "bun run smoke",
        })
        const files = [
          {
            path: "package.json",
            content:
              JSON.stringify(
                { name: "closure-project", private: true, type: "module", scripts: { smoke: "bun smoke.mjs" } },
                null,
                2,
              ) + "\n",
          },
          {
            path: "server.mjs",
            content:
              'export const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) { return new URL(request.url).pathname === "/health" ? Response.json({ok:true,name:"closure"}) : new Response(null,{status:404}) } })\n',
          },
          {
            path: "smoke.mjs",
            content:
              [
                'import {server} from "./server.mjs"',
                'const response = await fetch(new URL("/health", server.url)); const body = await response.json(); server.stop(true)',
                'if (response.status !== 200 || body.ok !== true || body.name !== "closure") process.exit(1)',
                'await Bun.write("smoke-result.json", JSON.stringify({status:response.status,body}))',
                'console.log("HTTP startup smoke passed")',
              ].join("\n") + "\n",
          },
        ]
        const passed = yield* run(test, {
          profile: saved.profile,
          text: "D2 generate and launch project",
          command: "bun run smoke",
          responses: [
            read("requirements", "requirements.md"),
            ...files.map((file, index) => write(`project-${index}`, file.path, file.content)),
            command("bun run smoke"),
            done(),
          ],
        })
        expect(passed.settled.result?.verification?.status).toBe("passed")
        expect(yield* Effect.promise(() => Bun.file(path.join(test.directory, "smoke-result.json")).json())).toEqual({
          status: 200,
          body: { ok: true, name: "closure" },
        })
        yield* Effect.forEach(files, (file) =>
          Effect.gen(function* () {
            const actual = yield* Effect.promise(() => Bun.file(path.join(test.directory, file.path)).text())
            expect(Hash.sha256(Buffer.from(actual))).toBe(Hash.sha256(Buffer.from(file.content)))
          }),
        )
        yield* report(
          test,
          "D2",
          [passed.settled],
          ["requirements.md", ...files.map((file) => file.path), "smoke-result.json"],
        )
      }),
    ),
  60_000,
)

it.live(
  "K2 cleans a known-answer CSV, records bad and empty values, and fails a missing-column input",
  () =>
    withEnv(enabled, () =>
      Effect.gen(function* () {
        const test = yield* setup([
          // This fixture checks the native exit code 2; PowerShell -Command maps it to 1.
          {
            relativePath: "omnixa.json",
            content: JSON.stringify({ shell: process.platform === "win32" ? "cmd.exe" : "/bin/sh" }),
          },
          {
            relativePath: "requirements.md",
            content:
              "Unquoted CSV with name and amount. Keep finite nonempty amounts; report bad and missing values by row. Missing amount column exits 2 without writing output.\n",
          },
          { relativePath: "input.csv", content: "name,amount\nAda,10\nBob,bad\nCara,\nDan,20.5\n" },
          { relativePath: "missing.csv", content: "name,total\nAda,10\n" },
        ])
        const saved = yield* saveProfile(test, {
          id: "k2",
          version: 1,
          inputPath: "requirements.md",
          goal: "Clean the known-answer amount table and report rejected rows",
          acceptance: "bun clean.mjs input.csv result.json",
        })
        const cleaner =
          [
            'const lines = (await Bun.file(process.argv[2]).text()).trimEnd().split("\\n")',
            'const header = lines.shift().split(","); const column = header.indexOf("amount"); const name = header.indexOf("name")',
            'if (column < 0 || name < 0) { console.error("Missing required column"); process.exit(2) }',
            "const rows = []; const rejected = []",
            'lines.forEach((line,index) => { const cells = line.split(","); const raw = cells[column]; const amount = Number(raw); if (raw === "" || !Number.isFinite(amount)) { rejected.push({row:index+2,reason:raw === "" ? "missing" : "invalid"}); return } rows.push({name:cells[name],amount}) })',
            "const result = {rows,rejected,total:rows.reduce((sum,row) => sum+row.amount,0)}",
            "await Bun.write(process.argv[3], JSON.stringify(result)); console.log(JSON.stringify(result))",
          ].join("\n") + "\n"
        const passed = yield* run(test, {
          profile: saved.profile,
          text: "K2 clean known values",
          command: "bun clean.mjs input.csv result.json",
          responses: [
            read("csv-requirements", "requirements.md"),
            read("csv-input", "input.csv"),
            write("cleaner", "clean.mjs", cleaner),
            command("bun clean.mjs input.csv result.json"),
            done(),
          ],
        })
        expect(passed.settled.result?.verification?.status).toBe("passed")
        expect(yield* Effect.promise(() => Bun.file(path.join(test.directory, "result.json")).json())).toEqual({
          rows: [
            { name: "Ada", amount: 10 },
            { name: "Dan", amount: 20.5 },
          ],
          rejected: [
            { row: 3, reason: "invalid" },
            { row: 4, reason: "missing" },
          ],
          total: 30.5,
        })
        const missing = yield* run(test, {
          existing: passed.sessionID,
          text: "K2 missing required column",
          command: "bun clean.mjs missing.csv missing-result.json",
          responses: [
            read("missing-column", "missing.csv"),
            command("bun clean.mjs missing.csv missing-result.json"),
            done(),
          ],
        })
        expect(missing.settled.result?.verification).toMatchObject({ status: "failed", claims: [{ exit: 2 }] })
        expect(yield* Effect.promise(() => Bun.file(path.join(test.directory, "missing-result.json")).exists())).toBe(
          false,
        )
        expect(missing.snapshot.digest).toBe(passed.snapshot.digest)
        yield* report(
          test,
          "K2",
          [passed.settled, missing.settled],
          ["requirements.md", "input.csv", "result.json", "missing.csv"],
        )
      }),
    ),
  60_000,
)
