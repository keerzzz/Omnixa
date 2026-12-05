import { rm } from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { sql } from "drizzle-orm"
import { Agent } from "@omnixa/core/agent"
import { AgentAsset } from "@omnixa/core/agent-asset"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { Session } from "@omnixa/core/session"
import { SessionContext } from "@omnixa/core/session/context"
import { Tool } from "@omnixa/core/tool"
import {
  SessionCompositionSnapshotTable,
  SessionInboxTable,
  SessionMessageTable,
  SessionTable,
} from "@omnixa/core/session/sql"
import { TestLLM } from "@omnixa/ai/testing"
import { Composition } from "@omnixa/schema/composition"
import { CompositionResolveError } from "@omnixa/protocol/errors"
import { withEnv } from "../../core/test/fixture/env"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { awaitWithTimeout, it } from "../../core/test/lib/effect"
import { Context, Effect, Exit, Schema, Scope, Stream } from "effect"
import { locationRefForRoute } from "../src/middleware/workspace-routing"
import { AssetHttpFixture } from "./fixture/asset-http"

const agentFile = {
  relativePath: "adopted-reviewer.md",
  content: [
    "---",
    "kind: agent",
    "name: adopted-reviewer",
    "description: A saved Coding root",
    "---",
    "Review the requested change and report findings.",
    "",
  ].join("\n"),
}

const model = Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("test-model") })

const setup = (options: { databasePath?: string; directory?: string } = {}) =>
  Effect.gen(function* () {
    const test = yield* AssetHttpFixture.setup({
      prefix: "omnixa-agent-adoption-",
      assetDirectory: ".omnixa/agents",
      model,
      files: [agentFile],
      ...(options.databasePath === undefined ? {} : { databasePath: options.databasePath }),
      ...(options.directory === undefined ? {} : { directory: options.directory }),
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
    const models = Context.get(test.local, Model.Service)
    yield* models.transform((editor) => editor.default.set(model.providerID, model.id))
    const content = yield* test.request("/agent-asset/content?path=adopted-reviewer.md")
    const readback = yield* Effect.promise(() => content.json())
    const root = new Composition.AssetRoot({
      source: "asset",
      id: Agent.ID.make("adopted-reviewer"),
      kind: "agent",
      relativePath: readback.relativePath,
      revision: Composition.Revision.make(readback.revision),
    })
    const location = { directory: test.directory }
    const planned = yield* test.request("/api/session/plan-agent", { body: { location, root, model } })
    expect(planned.status).toBe(200)
    const plan = Schema.decodeUnknownSync(Schema.Struct({ data: Composition.Plan }))(
      yield* Effect.promise(() => planned.json()),
    ).data
    return { ...test, root, location, plan }
  })

const state = Effect.fnUntraced(function* (test: Effect.Success<ReturnType<typeof setup>>) {
  return {
    sessions: yield* test.database.db.select().from(SessionTable).all(),
    snapshots: yield* test.database.db.select().from(SessionCompositionSnapshotTable).all(),
    inbox: yield* test.database.db.select().from(SessionInboxTable).all(),
    messages: yield* test.database.db.select().from(SessionMessageTable).all(),
  }
})

it.live("adopts a saved Agent as a frozen Coding root and runs it through the ordinary Session Runner", () =>
  withEnv({}, () =>
    Effect.gen(function* () {
      const test = yield* setup()
      expect(test.plan.valid).toBe(true)
      expect(test.plan.adoption).toBeDefined()
      expect(yield* state(test)).toMatchObject({ sessions: [], snapshots: [], inbox: [], messages: [] })

      const id = Session.ID.create()
      const body = {
        id,
        mode: "coding",
        location: test.location,
        agent: test.root.id,
        model,
        agentAdoption: {
          root: test.root,
          expectedPlanDigest: test.plan.digest,
          adoption: test.plan.adoption,
        },
      }
      const created = yield* test.request("/api/session", { body })
      expect(created.status).toBe(200)
      expect(yield* Effect.promise(() => created.json())).toMatchObject({
        data: { id, mode: "coding", agent: test.root.id, location: test.location },
      })
      expect((yield* state(test)).snapshots).toHaveLength(1)
      yield* Effect.promise(() =>
        Bun.write(
          test.directory + "/.omnixa/agents/" + agentFile.relativePath,
          agentFile.content.replace(
            "Review the requested change and report findings.",
            "Replacement Agent instructions.",
          ),
        ),
      )

      const titles = [TestLLM.text("Adoption title", "adoption-title")]
      const replies = [TestLLM.text("Review complete", "adoption-review")]
      yield* test.llm.serve((request) => {
        const next =
          request.tools.length === 0 && request.generation?.maxTokens === undefined ? titles.shift() : replies.shift()
        return next ?? Stream.die(new Error("Unexpected TestLLM request"))
      })
      const prompted = yield* test.request("/api/session/" + id + "/prompt", { body: { text: "Review this change." } })
      expect(prompted.status).toBe(200)
      yield* awaitWithTimeout(test.sessions.wait(id), "Adopted Coding prompt did not settle", "10 seconds")
      yield* awaitWithTimeout(test.llm.wait(2), "Title and adopted Coding prompt did not both run", "10 seconds")
      const requests = yield* test.llm.requests()
      expect(
        requests
          .map((request) => JSON.stringify(request))
          .some((request) => request.includes("Review the requested change and report findings.")),
      ).toBe(true)
      expect(
        requests
          .map((request) => JSON.stringify(request))
          .some((request) => request.includes("Replacement Agent instructions.")),
      ).toBe(false)
      expect((yield* state(test)).messages.some((message) => JSON.stringify(message).includes("Review complete"))).toBe(
        true,
      )

      const retried = yield* test.request("/api/session", { body })
      expect(retried.status).toBe(200)
      expect((yield* state(test)).sessions).toHaveLength(1)
      expect(yield* test.llm.requests()).toHaveLength(2)
    }),
  ),
)

it.live(
  "forks an adopted Coding Session with its frozen assembly while preserving original adoption receipt identity",
  () =>
    withEnv({}, () =>
      Effect.gen(function* () {
        const test = yield* setup()
        const id = Session.ID.create()
        const body = {
          id,
          mode: "coding",
          location: test.location,
          agent: test.root.id,
          model,
          agentAdoption: {
            root: test.root,
            expectedPlanDigest: test.plan.digest,
            adoption: test.plan.adoption,
          },
        }
        const created = yield* test.request("/api/session", { body })
        expect(created.status).toBe(200)

        yield* Effect.promise(() =>
          Bun.write(
            test.directory + "/.omnixa/agents/" + agentFile.relativePath,
            agentFile.content.replace(
              "Review the requested change and report findings.",
              "Replacement Agent instructions.",
            ),
          ),
        )
        const agents = Context.get(test.local, Agent.Service)
        yield* agents.transform((editor) => {
          editor.remove(Agent.ID.make("build"))
          editor.default(Agent.ID.make("plan"))
          editor.remove(Agent.ID.make("title"))
        })

        yield* test.llm.push(TestLLM.text("Initial review complete", "adoption-fork-seed"))
        const seeded = yield* test.request("/api/session/" + id + "/prompt", { body: { text: "Seed initial turn." } })
        expect(seeded.status).toBe(200)
        yield* awaitWithTimeout(test.sessions.wait(id), "Seed prompt did not settle", "10 seconds")
        yield* awaitWithTimeout(test.llm.wait(1), "Seed LLM call did not settle", "10 seconds")

        const boundary = (yield* state(test)).messages.find(
          (message) => message.session_id === id && message.type === "user",
        )
        if (!boundary) throw new Error("Expected seeded user message boundary")

        const forked = yield* test.request("/api/session/" + id + "/fork", {
          body: { before: boundary.id },
        })
        expect(forked.status).toBe(200)
        const forkedBody = yield* Effect.promise(() => forked.json())
        expect(forkedBody).toMatchObject({
          data: { mode: "coding", agent: test.root.id, location: test.location },
        })
        const branchID = Session.ID.make(forkedBody.data.id)
        expect(branchID).not.toBe(id)

        const sessionContext = Context.get(test.local, SessionContext.Service)
        const selected = yield* sessionContext.select(branchID)
        expect(selected.agent.id).toBe(test.root.id)
        const branchSnapshot = (yield* state(test)).snapshots.find((row) => row.session_id === branchID)
        if (!branchSnapshot) throw new Error("Expected frozen snapshot row on forked session")
        expect(branchSnapshot.version).toBe(2)
        expect(branchSnapshot.session_id).toBe(branchID)
        expect(branchSnapshot.digest).toBe(test.plan.digest)
        const branchData = Schema.decodeUnknownSync(Composition.SnapshotDataV2)(branchSnapshot.data)
        expect(branchData.adoptionReceipt).toMatchObject({ sessionID: id })
        expect(branchData.adoptionReceipt?.sessionID).not.toBe(branchID)

        const overrideRejected = yield* test.sessions
          .fork({ sessionID: id, before: boundary.id, agent: Agent.ID.make("plan") })
          .pipe(Effect.flip)
        expect(overrideRejected).toMatchObject({
          _tag: "Session.CompositionConflictError",
          reason: "custom_root_requires_frozen_root",
        })

        const forkRetry = yield* test.sessions.fork({
          id: branchID,
          sessionID: id,
          before: boundary.id,
        })
        expect(forkRetry.id).toBe(branchID)
        expect((yield* state(test)).snapshots).toHaveLength(2)

        const replayOnFork = yield* test.request("/api/session", {
          body: { ...body, id: branchID },
        })
        expect(replayOnFork.status).toBe(400)

        const replayOriginal = yield* test.request("/api/session", { body })
        expect(replayOriginal.status).toBe(200)

        yield* test.llm.push(TestLLM.text("Forked review complete", "adoption-fork-run"))
        const branchPrompt = yield* test.request("/api/session/" + branchID + "/prompt", {
          body: { text: "Continue review on fork." },
        })
        expect(branchPrompt.status).toBe(200)
        yield* awaitWithTimeout(test.sessions.wait(branchID), "Forked Coding prompt did not settle", "10 seconds")
        yield* awaitWithTimeout(test.llm.wait(2), "Forked Coding LLM call did not run", "10 seconds")
        const requests = yield* test.llm.requests()
        expect(requests).toHaveLength(2)
        expect(JSON.stringify(requests[1])).toContain("Review the requested change and report findings.")
        expect(JSON.stringify(requests[1])).not.toContain("Replacement Agent instructions.")
        expect(
          (yield* state(test)).messages.some(
            (message) => message.session_id === branchID && JSON.stringify(message).includes("Forked review complete"),
          ),
        ).toBe(true)
      }),
    ),
)

it.live(
  "runs, interrupts, resumes, restarts, and blocks missing dependencies without falling back when Build is withdrawn",
  () =>
    withEnv({}, () =>
      Effect.gen(function* () {
        const scratch = yield* tmpdirScoped("omnixa-a1-restart-")
        const snapshotPath = path.join(scratch.path, "adopted-coding.sqlite")
        const projectDirectory = path.join(scratch.path, "project")
        const bootScope = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(bootScope, Exit.void))
        const first = yield* setup({ directory: projectDirectory }).pipe(Effect.provideService(Scope.Scope, bootScope))
        const id = Session.ID.create()
        const created = yield* first.request("/api/session", {
          body: {
            id,
            mode: "coding",
            location: first.location,
            agent: first.root.id,
            model,
            agentAdoption: {
              root: first.root,
              expectedPlanDigest: first.plan.digest,
              adoption: first.plan.adoption,
            },
          },
        })
        expect(created.status).toBe(200)

        const agents = Context.get(first.local, Agent.Service)
        yield* agents.transform((editor) => {
          editor.remove(Agent.ID.make("build"))
          editor.default(Agent.ID.make("plan"))
          editor.remove(Agent.ID.make("title"))
        })
        expect(yield* agents.get(Agent.ID.make("build"))).toBeUndefined()

        // Changing default only affects newly created un-adopted Coding sessions; the adopted Session keeps its snapshot.
        const unadoptedResponse = yield* first.request("/api/session", {
          body: { mode: "coding", location: first.location, model },
        })
        expect(unadoptedResponse.status).toBe(200)
        const unadopted = (yield* Effect.promise(() => unadoptedResponse.json())).data
        expect(unadopted.agent).toBe("plan")
        expect((yield* first.sessions.get(id)).agent).toBe(first.root.id)

        // Interrupt an active physical attempt on the adopted Session, then resume with a new prompt.
        yield* first.llm.push(TestLLM.hangAfter())
        const hung = yield* first.request("/api/session/" + id + "/prompt", { body: { text: "Start long review." } })
        expect(hung.status).toBe(200)
        yield* awaitWithTimeout(first.llm.wait(1), "Adopted Coding streaming call did not start", "10 seconds")
        const interrupted = yield* first.request("/api/session/" + id + "/interrupt", { body: {} })
        expect(interrupted.status).toBe(200)
        expect(yield* Effect.promise(() => interrupted.json())).toMatchObject({ interrupted: true })
        yield* awaitWithTimeout(
          first.sessions.wait(id),
          "Interrupted adopted Coding session did not settle",
          "10 seconds",
        )

        yield* first.llm.push(TestLLM.text("Resumed without Build", "a1-resume"))
        const resumed = yield* first.request("/api/session/" + id + "/prompt", {
          body: { text: "Continue after interruption." },
        })
        expect(resumed.status).toBe(200)
        yield* awaitWithTimeout(first.sessions.wait(id), "Resumed adopted Coding session did not settle", "10 seconds")
        expect(
          (yield* state(first)).messages.some((message) => JSON.stringify(message).includes("Resumed without Build")),
        ).toBe(true)

        // Missing captured tool blocks explicitly instead of silently falling back to Plan.
        const registry = Context.get(first.local, Tool.Service)
        const sessionContext = Context.get(first.local, SessionContext.Service)
        const savedRead = (yield* registry.list()).find((tool) => tool.id === "read")
        if (!savedRead) throw new Error("Expected builtin read tool in captured catalog")
        yield* registry.transform((editor) => editor.remove("read"))
        const missingDep = yield* sessionContext.select(id).pipe(Effect.flip)
        expect(missingDep).toMatchObject({
          _tag: "SessionComposition.DependencyMissingError",
        })
        expect((yield* first.sessions.get(id)).agent).toBe(first.root.id)
        yield* registry.transform((editor) => editor.add(savedRead), savedRead.producer)

        // Cold SQLite reopen with both Build withdrawn and the disk agent asset absent still runs the frozen snapshot.
        yield* first.database.db.run(sql`VACUUM INTO ${snapshotPath}`)
        const originalDirectory = first.directory
        yield* Scope.close(bootScope, Exit.void)
        yield* Effect.promise(() => rm(originalDirectory, { recursive: true, force: true }))

        const reopened = yield* AssetHttpFixture.setup({
          prefix: "omnixa-agent-adoption-reopen-",
          assetDirectory: ".omnixa/agents",
          directory: originalDirectory,
          databasePath: snapshotPath,
          model,
          files: [],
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
        ]).pipe(Effect.provideContext(reopened.local))
        yield* Context.get(reopened.local, Model.Service).transform((editor) =>
          editor.default.set(model.providerID, model.id),
        )
        yield* Context.get(reopened.local, Agent.Service).transform((editor) => {
          editor.remove(Agent.ID.make("build"))
          editor.default(Agent.ID.make("plan"))
          editor.remove(Agent.ID.make("title"))
        })

        yield* reopened.llm.push(TestLLM.text("Cold restart review complete", "a1-cold-restart"))
        const afterRestart = yield* reopened.request("/api/session/" + id + "/prompt", {
          body: { text: "Verify cold restart." },
        })
        expect(afterRestart.status).toBe(200)
        yield* awaitWithTimeout(reopened.sessions.wait(id), "Cold-reopened Coding session did not settle", "10 seconds")
        const restartRequests = yield* reopened.llm.requests()
        expect(restartRequests).toHaveLength(1)
        expect(JSON.stringify(restartRequests[0])).toContain("Review the requested change and report findings.")
        expect(
          (yield* reopened.database.db.select().from(SessionMessageTable).all()).some((message) =>
            JSON.stringify(message).includes("Cold restart review complete"),
          ),
        ).toBe(true)
      }),
    ),
)

it.live("rejects missing or cross-Location confirmations before creating durable work", () =>
  withEnv({}, () =>
    Effect.gen(function* () {
      const test = yield* setup()
      const before = yield* state(test)
      const unconfirmed = yield* test.request("/api/session", {
        body: {
          id: Session.ID.create(),
          mode: "coding",
          location: test.location,
          agent: test.root.id,
          model,
          agentAdoption: { root: test.root, expectedPlanDigest: test.plan.digest },
        },
      })
      expect(unconfirmed.status).toBe(422)
      expect(
        Schema.decodeUnknownSync(CompositionResolveError)(yield* Effect.promise(() => unconfirmed.json())),
      ).toMatchObject({
        diagnostics: [{ code: "adoption_confirmation_required" }],
      })
      expect(yield* state(test)).toEqual(before)

      yield* Effect.promise(() =>
        Bun.write(test.other + "/.omnixa/agents/" + agentFile.relativePath, agentFile.content),
      )
      const otherLocation = { directory: test.other }
      const otherContext = yield* test.locations.contextEffect(locationRefForRoute(otherLocation))
      yield* useOfflineCatalog([
        {
          info: Provider.Info.make({
            ...Provider.Info.empty(model.providerID),
            activation: "enabled",
            package: "@omnixa/ai/providers/openai/responses",
          }),
          models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
        },
      ]).pipe(Effect.provideContext(otherContext))
      yield* Context.get(otherContext, Model.Service).transform((editor) =>
        editor.default.set(model.providerID, model.id),
      )
      yield* Context.get(otherContext, AgentAsset.Service).reload()
      const replay = yield* test.request("/api/session", {
        directory: test.other,
        body: {
          id: Session.ID.create(),
          mode: "coding",
          location: otherLocation,
          agent: test.root.id,
          model,
          agentAdoption: {
            root: test.root,
            expectedPlanDigest: test.plan.digest,
            adoption: test.plan.adoption,
          },
        },
      })
      expect(replay.status).toBe(422)
      expect(
        Schema.decodeUnknownSync(CompositionResolveError)(yield* Effect.promise(() => replay.json())),
      ).toMatchObject({
        diagnostics: [{ code: "adoption_target_mismatch" }],
      })
      expect(yield* state(test)).toEqual(before)
      expect(yield* test.llm.requests()).toEqual([])
    }),
  ),
)
